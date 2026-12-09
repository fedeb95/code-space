import * as vscode from 'vscode';
import { buildGraph } from '@code-space/graph-core';
import { loadRepos } from './workspace';
import { callsForType, GraphIndex } from './calls';
import { FromWebview, ToWebview } from '@code-space/protocol';

let panel: vscode.WebviewPanel | undefined;
let index: GraphIndex | undefined;
let building: Promise<GraphIndex> | undefined;
let lastRevealed: string | undefined;

function post(msg: ToWebview) {
  panel?.webview.postMessage(msg);
}

async function rebuild(): Promise<GraphIndex> {
  if (building) return building;
  building = (async () => {
    const started = Date.now();
    post({ type: 'status', text: 'Scansione dei repository…' });
    const repos = await loadRepos((m) => post({ type: 'status', text: m }));
    const graph = buildGraph(repos);
    index = new GraphIndex(graph);
    const types = graph.nodes.filter((n) => n.kind !== 'method' && n.kind !== 'package' && n.kind !== 'repo').length;
    post({ type: 'graph', graph });
    post({
      type: 'status',
      text: `${graph.repos.length} repository · ${types} tipi · ${graph.edges.length} legami · ${Date.now() - started} ms`,
    });
    for (const w of graph.warnings.slice(0, 5)) console.warn(`[Code Space] ${w}`);
    return index;
  })();
  try {
    return await building;
  } finally {
    building = undefined;
  }
}

function nonce() {
  let s = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function html(webview: vscode.Webview, extUri: vscode.Uri): string {
  const n = nonce();
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'media', 'viewer.js'));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'media', 'viewer.css'));
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>Code Space 3D</title>
</head>
<body>
<div id="app"></div>
<script nonce="${n}" src="${script}"></script>
</body>
</html>`;
}

async function openNode(id: string) {
  const node = index?.byId.get(id);
  if (!node?.uri || node.line === undefined) return;
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(node.uri));
  const pos = new vscode.Position(node.line, 0);
  lastRevealed = id; // evita che il focus dell'editor rimandi indietro lo stesso nodo
  await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    selection: new vscode.Range(pos, pos),
    preserveFocus: false,
  });
}

function revealEditor(editor: vscode.TextEditor | undefined) {
  if (!panel || !index || !editor || editor.document.languageId !== 'java') return;
  const node = index.nodeAt(editor.document.uri.toString(), editor.selection.active.line);
  if (!node || node.id === lastRevealed) return;
  lastRevealed = node.id;
  post({ type: 'reveal', id: node.id });
}

function openPanel(context: vscode.ExtensionContext) {
  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside);
    return;
  }
  panel = vscode.window.createWebviewPanel('codeSpace', 'Code Space 3D', vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
  });
  panel.webview.html = html(panel.webview, context.extensionUri);
  panel.onDidDispose(() => (panel = undefined), null, context.subscriptions);

  panel.webview.onDidReceiveMessage(
    async (msg: FromWebview) => {
      switch (msg.type) {
        case 'ready':
          if (index) post({ type: 'graph', graph: index.graph });
          else await rebuild();
          revealEditor(vscode.window.activeTextEditor);
          break;
        case 'refresh':
          await rebuild();
          break;
        case 'open':
          await openNode(msg.id);
          break;
        case 'loadCalls': {
          if (!index) break;
          post({ type: 'status', text: 'Chiedo le chiamate al language server…' });
          try {
            const edges = await callsForType(index, msg.typeId);
            post({ type: 'calls', typeId: msg.typeId, edges });
            post({ type: 'status', text: `${edges.length} chiamate trovate` });
          } catch (e) {
            post({ type: 'status', text: `Chiamate non disponibili: il language server Java è attivo? (${String(e)})` });
          }
          break;
        }
      }
    },
    null,
    context.subscriptions,
  );
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('codeSpace.open', () => openPanel(context)),
    vscode.commands.registerCommand('codeSpace.refresh', () => rebuild()),
    vscode.commands.registerCommand('codeSpace.revealCurrent', () => {
      openPanel(context);
      lastRevealed = undefined;
      revealEditor(vscode.window.activeTextEditor);
    }),
  );

  // Editor → vista 3D
  let timer: NodeJS.Timeout | undefined;
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (!vscode.workspace.getConfiguration('codeSpace').get('followEditor', true)) return;
      clearTimeout(timer);
      timer = setTimeout(() => revealEditor(e.textEditor), 250);
    }),
  );

  // Ricostruzione quando i file Java cambiano
  let rebuildTimer: NodeJS.Timeout | undefined;
  const schedule = () => {
    if (!panel) {
      index = undefined; // verrà ricostruito alla prossima apertura
      return;
    }
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => rebuild(), 1500);
  };
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.java');
  watcher.onDidCreate(schedule);
  watcher.onDidChange(schedule);
  watcher.onDidDelete(schedule);
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeWorkspaceFolders(schedule),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('codeSpace')) schedule();
    }),
  );
}

export function deactivate() {}
