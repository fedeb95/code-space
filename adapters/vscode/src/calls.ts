// Chiamate tra metodi, chieste al language server solo quando servono
// (quando nella vista 3D si apre una classe). Funziona con qualsiasi
// linguaggio il cui language server supporti la call hierarchy.

import * as vscode from 'vscode';
import { CodeEdge, CodeGraph, CodeNode } from '@code-space/protocol';

export class GraphIndex {
  readonly byId = new Map<string, CodeNode>();
  private readonly byUri = new Map<string, CodeNode[]>();
  private readonly typeByFqn = new Map<string, CodeNode>();

  constructor(readonly graph: CodeGraph) {
    for (const n of graph.nodes) {
      this.byId.set(n.id, n);
      if (n.uri) {
        const list = this.byUri.get(n.uri) ?? [];
        list.push(n);
        this.byUri.set(n.uri, list);
      }
      if (n.kind !== 'method' && n.kind !== 'package' && n.kind !== 'repo' && !this.typeByFqn.has(n.fqn)) {
        this.typeByFqn.set(n.fqn, n);
      }
    }
  }

  /** Il nodo più interno (metodo, poi tipo) che contiene la riga. */
  nodeAt(uri: string, line: number): CodeNode | undefined {
    let best: CodeNode | undefined;
    for (const n of this.byUri.get(uri) ?? []) {
      if (n.line === undefined || n.endLine === undefined) continue;
      if (line < n.line || line > n.endLine) continue;
      if (!best || n.endLine - n.line < best.endLine! - best.line!) best = n;
    }
    return best;
  }

  methodsOf(typeId: string): CodeNode[] {
    return this.graph.nodes.filter((n) => n.kind === 'method' && n.parent === typeId);
  }

  /** Associa un elemento della call hierarchy a un nodo del grafo, anche se sta in un jar. */
  resolveItem(item: vscode.CallHierarchyItem): CodeNode | undefined {
    if (item.uri.scheme === 'file') {
      const n = this.nodeAt(item.uri.toString(), item.selectionRange.start.line);
      if (n) return n;
    }
    // Codice di un altro repository visto come classe compilata (es. jdt://):
    // jdtls mette il nome qualificato della classe in `detail`.
    const owner = item.detail ? this.typeByFqn.get(item.detail.replace(/<.*$/, '').trim()) : undefined;
    if (!owner) return undefined;
    const name = item.name.replace(/\(.*$/, '');
    return this.methodsOf(owner.id).find((m) => m.name === `${name}()`) ?? owner;
  }
}

async function prepare(method: CodeNode): Promise<vscode.CallHierarchyItem | undefined> {
  if (!method.uri || method.line === undefined) return undefined;
  const uri = vscode.Uri.parse(method.uri);
  const doc = await vscode.workspace.openTextDocument(uri);
  const name = method.name.replace(/\(\)$/, '');
  const text = doc.lineAt(method.line).text;
  const col = Math.max(0, text.search(new RegExp(`\\b${name}\\s*\\(`)));
  const items = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>(
    'vscode.prepareCallHierarchy',
    uri,
    new vscode.Position(method.line, col),
  );
  return items?.[0];
}

/** Chiamate in entrata e in uscita per tutti i metodi di un tipo (al massimo `limit`). */
export async function callsForType(index: GraphIndex, typeId: string, limit = 60): Promise<CodeEdge[]> {
  const edges = new Map<string, CodeEdge>();
  const add = (a: CodeNode | undefined, b: CodeNode | undefined) => {
    if (!a || !b || a.id === b.id) return;
    edges.set(`${a.id}|${b.id}`, { source: a.id, target: b.id, kind: 'calls', crossRepo: a.repo !== b.repo });
  };

  for (const method of index.methodsOf(typeId).slice(0, limit)) {
    let item: vscode.CallHierarchyItem | undefined;
    try {
      item = await prepare(method);
    } catch {
      continue;
    }
    if (!item) continue;
    const [outgoing, incoming] = await Promise.all([
      vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', item),
      vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>('vscode.provideIncomingCalls', item),
    ]);
    for (const c of outgoing ?? []) add(method, index.resolveItem(c.to));
    for (const c of incoming ?? []) add(index.resolveItem(c.from), method);
  }
  return [...edges.values()];
}
