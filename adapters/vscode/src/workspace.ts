// Trova i repository e legge i file Java usando le API di VS Code.

import * as vscode from 'vscode';
import type { RepoInput, SourceFile } from '@code-space/graph-core';

interface RepoRoot {
  name: string;
  uri: vscode.Uri;
}

const decoder = new TextDecoder('utf-8');

function config() {
  return vscode.workspace.getConfiguration('codeSpace');
}

/** Nomi di cartella da saltare, ricavati dal glob di esclusione ({a,b,c}). */
function excludedDirNames(glob: string): Set<string> {
  const m = glob.match(/\{([^}]+)\}/);
  const names = m ? m[1].split(',') : ['node_modules', 'target', 'build', 'out', 'bin', '.gradle', '.git'];
  return new Set(names.map((s) => s.trim()).concat('.git'));
}

async function isDir(uri: vscode.Uri): Promise<boolean> {
  try {
    return (await vscode.workspace.fs.stat(uri)).type === vscode.FileType.Directory;
  } catch {
    return false;
  }
}

/** Cartelle del workspace, sottocartelle con .git (se richiesto) e repository extra. */
export async function discoverRepos(): Promise<RepoRoot[]> {
  const roots: RepoRoot[] = [];
  const seen = new Set<string>();
  const addRoot = (uri: vscode.Uri, name: string) => {
    const key = uri.toString();
    if (seen.has(key)) return;
    seen.add(key);
    // nomi univoci anche se due cartelle hanno lo stesso nome
    let unique = name;
    let k = 2;
    while (roots.some((r) => r.name === unique)) unique = `${name}-${k++}`;
    roots.push({ name: unique, uri });
  };

  const nested = config().get<boolean>('detectNestedRepositories', true);
  const skip = excludedDirNames(config().get<string>('exclude', ''));

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    addRoot(folder.uri, folder.name);
    if (!nested) continue;
    // cerca .git fino a 2 livelli sotto la cartella del workspace
    const scan = async (dir: vscode.Uri, level: number) => {
      if (level > 2) return;
      let entries: [string, vscode.FileType][] = [];
      try {
        entries = await vscode.workspace.fs.readDirectory(dir);
      } catch {
        return;
      }
      for (const [name, type] of entries) {
        if (type !== vscode.FileType.Directory || skip.has(name) || name.startsWith('.')) continue;
        const child = vscode.Uri.joinPath(dir, name);
        if (await isDir(vscode.Uri.joinPath(child, '.git'))) addRoot(child, name);
        await scan(child, level + 1);
      }
    };
    await scan(folder.uri, 1);
  }

  for (const p of config().get<string[]>('extraRepositories', [])) {
    const uri = vscode.Uri.file(p);
    if (await isDir(uri)) addRoot(uri, p.split(/[\\/]/).filter(Boolean).pop() ?? p);
  }
  return roots;
}

async function walkJava(dir: vscode.Uri, skip: Set<string>, out: vscode.Uri[]) {
  let entries: [string, vscode.FileType][] = [];
  try {
    entries = await vscode.workspace.fs.readDirectory(dir);
  } catch {
    return;
  }
  for (const [name, type] of entries) {
    const child = vscode.Uri.joinPath(dir, name);
    if (type === vscode.FileType.Directory) {
      if (!skip.has(name)) await walkJava(child, skip, out);
    } else if (name.endsWith('.java')) {
      out.push(child);
    }
  }
}

/** Legge i file .java di ogni repository; ogni file va al repository più interno che lo contiene. */
export async function loadRepos(progress?: (msg: string) => void): Promise<RepoInput[]> {
  const roots = await discoverRepos();
  const exclude = config().get<string>('exclude', '');
  const skip = excludedDirNames(exclude);

  const all = new Map<string, vscode.Uri>();
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const found = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.java'), exclude || undefined);
    for (const u of found) all.set(u.toString(), u);
  }
  // repository fuori dal workspace: findFiles non li vede, quindi si scorre il file system
  for (const r of roots) {
    if (vscode.workspace.getWorkspaceFolder(r.uri)) continue;
    const found: vscode.Uri[] = [];
    await walkJava(r.uri, skip, found);
    for (const u of found) all.set(u.toString(), u);
  }

  const sorted = [...roots].sort((a, b) => b.uri.path.length - a.uri.path.length);
  const byRepo = new Map<string, vscode.Uri[]>(roots.map((r) => [r.name, []]));
  for (const u of all.values()) {
    const owner = sorted.find((r) => u.path === r.uri.path || u.path.startsWith(r.uri.path.replace(/\/$/, '') + '/'));
    if (owner) byRepo.get(owner.name)!.push(u);
  }

  const result: RepoInput[] = [];
  let done = 0;
  const total = all.size;
  for (const r of roots) {
    const uris = byRepo.get(r.name)!;
    if (!uris.length) continue;
    const files: SourceFile[] = [];
    for (let i = 0; i < uris.length; i += 64) {
      const batch = uris.slice(i, i + 64);
      const texts = await Promise.all(
        batch.map(async (u) => {
          try {
            return decoder.decode(await vscode.workspace.fs.readFile(u));
          } catch {
            return undefined;
          }
        }),
      );
      batch.forEach((u, k) => {
        const text = texts[k];
        if (text !== undefined) files.push({ uri: u.toString(), text });
      });
      done += batch.length;
      progress?.(`Lettura file ${done}/${total}`);
    }
    result.push({ name: r.name, files });
  }
  return result;
}
