// Costruisce il grafo a partire dai file Java di uno o più repository.
// Funzione pura (niente vscode), così si può testare in Node.
//
// I tipi sono identificati dal nome qualificato (FQN): è questo che permette
// i legami tra repository diversi, anche quando il codice dell'altro repo
// arriva come jar compilato e il language server non lo collega al sorgente.

import { CodeEdge, CodeGraph, CodeNode, EdgeKind, ids } from '@code-space/protocol';
import { JavaFile, scanJava } from './javaScanner';

export interface SourceFile {
  uri: string;
  text: string;
}

export interface RepoInput {
  name: string;
  files: SourceFile[];
}

const repoId = ids.repo;
const packageId = ids.package;
const typeId = ids.type;

interface ParsedFile {
  repo: string;
  uri: string;
  java: JavaFile;
  /** id dei tipi dichiarati nel file, nello stesso ordine di java.types */
  typeIds: string[];
}

export function buildGraph(repos: RepoInput[]): CodeGraph {
  const nodes = new Map<string, CodeNode>();
  const warnings: string[] = [];
  const parsed: ParsedFile[] = [];

  // fqn -> id dei tipi (più di uno se lo stesso FQN esiste in più repo)
  const byFqn = new Map<string, string[]>();
  // package fqn -> (nome semplice -> id dei tipi)
  const byPackage = new Map<string, Map<string, string[]>>();

  const add = (n: CodeNode) => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
    return nodes.get(n.id)!;
  };
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };

  // 1. Nodi: repo, package, tipi, metodi
  for (const repo of repos) {
    add({ id: repoId(repo.name), kind: 'repo', name: repo.name, fqn: repo.name, repo: repo.name, weight: 0 });
    for (const f of repo.files) {
      let java: JavaFile;
      try {
        java = scanJava(f.text);
      } catch (e) {
        warnings.push(`Impossibile leggere ${f.uri}: ${String(e)}`);
        continue;
      }
      const pkgName = java.pkg || '(default)';
      const pid = packageId(repo.name, java.pkg);
      add({ id: pid, kind: 'package', name: pkgName, fqn: java.pkg, parent: repoId(repo.name), repo: repo.name, weight: 0 });

      const fileTypeIds: string[] = [];
      java.types.forEach((t) => {
        const fqn = java.pkg ? `${java.pkg}.${t.path}` : t.path;
        const id = typeId(repo.name, fqn);
        fileTypeIds.push(id);
        const parent = t.parentIndex !== undefined ? fileTypeIds[t.parentIndex] : pid;
        add({
          id, kind: t.kind, name: t.name, fqn, parent, repo: repo.name,
          uri: f.uri, line: t.line, endLine: t.endLine,
          weight: Math.max(1, t.endLine - t.line + 1),
        });
        const existing = byFqn.get(fqn);
        if (existing && existing.some((x) => !x.startsWith(`t:${repo.name}:`))) {
          warnings.push(`${fqn} è definito in più repository`);
        }
        push(byFqn, fqn, id);
        if (t.parentIndex === undefined) {
          if (!byPackage.has(java.pkg)) byPackage.set(java.pkg, new Map());
          push(byPackage.get(java.pkg)!, t.name, id);
        }
        for (const m of t.methods) {
          add({
            id: ids.method(id, m.name, m.line),
            kind: 'method',
            name: `${m.name}()`,
            fqn: `${fqn}.${m.name}`,
            parent: id,
            repo: repo.name,
            uri: f.uri,
            line: m.line,
            endLine: m.endLine,
            weight: Math.max(1, m.endLine - m.line + 1),
          });
        }
      });
      parsed.push({ repo: repo.name, uri: f.uri, java, typeIds: fileTypeIds });
    }
  }

  // Preferisce il tipo nello stesso repository quando un FQN è duplicato.
  const pick = (ids: string[] | undefined, repo: string) =>
    ids?.find((id) => id.startsWith(`t:${repo}:`)) ?? ids?.[0];

  // 2. Legami
  const edges = new Map<string, CodeEdge>();
  const addEdge = (source: string, target: string | undefined, kind: EdgeKind) => {
    if (!target || source === target) return;
    const a = nodes.get(source);
    const b = nodes.get(target);
    if (!a || !b) return;
    // un 'uses' non serve se c'è già un legame più forte tra gli stessi tipi
    if (kind === 'uses' && (edges.has(`${source}|${target}|extends`) || edges.has(`${source}|${target}|implements`))) return;
    if (kind !== 'uses') edges.delete(`${source}|${target}|uses`);
    edges.set(`${source}|${target}|${kind}`, { source, target, kind, crossRepo: a.repo !== b.repo });
  };

  for (const pf of parsed) {
    const { java, repo } = pf;
    const explicit = new Map<string, string>(); // nome semplice -> fqn importato
    const wildcards: string[] = [];
    const staticTargets: string[] = [];
    for (const imp of java.imports) {
      if (imp.isStatic) {
        // import static a.b.C.m oppure a.b.C.*: il tipo è a.b.C
        const cls = imp.wildcard ? imp.name : imp.name.split('.').slice(0, -1).join('.');
        staticTargets.push(cls);
      } else if (imp.wildcard) {
        wildcards.push(imp.name);
      } else {
        explicit.set(imp.name.split('.').pop()!, imp.name);
      }
    }
    const local = new Map<string, string>(); // tipi annidati dello stesso file
    java.types.forEach((t, i) => local.set(t.name, pf.typeIds[i]));

    const resolveSimple = (name: string): string | undefined => {
      if (local.has(name)) return local.get(name);
      const imported = explicit.get(name);
      if (imported) return pick(byFqn.get(imported), repo);
      const same = byPackage.get(java.pkg)?.get(name);
      if (same) return pick(same, repo);
      for (const w of wildcards) {
        const hit = byPackage.get(w)?.get(name);
        if (hit) return pick(hit, repo);
      }
      return undefined;
    };
    const resolve = (name: string): string | undefined => {
      if (!name.includes('.')) return resolveSimple(name);
      const direct = pick(byFqn.get(name), repo);
      if (direct) return direct;
      // Outer.Inner: risolvi Outer e aggiungi il resto
      const [head, ...rest] = name.split('.');
      const outer = resolveSimple(head);
      if (!outer) return undefined;
      const outerFqn = nodes.get(outer)!.fqn;
      return pick(byFqn.get(`${outerFqn}.${rest.join('.')}`), repo);
    };

    java.types.forEach((t, i) => {
      const id = pf.typeIds[i];
      for (const e of t.extends) {
        // un'interfaccia che estende un'interfaccia resta 'extends'
        addEdge(id, resolve(e), 'extends');
      }
      for (const e of t.implements) addEdge(id, resolve(e), 'implements');
    });

    // 'uses' a livello di file, attribuito al primo tipo di primo livello
    const primaryIndex = java.types.findIndex((t) => t.parentIndex === undefined);
    if (primaryIndex < 0) continue;
    const primary = pf.typeIds[primaryIndex];
    const ownNames = new Set(java.types.map((t) => t.name));
    for (const name of java.usedNames) {
      if (ownNames.has(name)) continue;
      addEdge(primary, resolveSimple(name), 'uses');
    }
    for (const cls of staticTargets) addEdge(primary, pick(byFqn.get(cls), repo), 'uses');
  }

  // 3. Pesi aggregati per package e repository
  for (const n of nodes.values()) {
    if (n.kind === 'method' || n.kind === 'repo' || n.kind === 'package') continue;
    const parent = n.parent ? nodes.get(n.parent) : undefined;
    if (parent?.kind === 'package') {
      parent.weight += n.weight;
      const repoNode = nodes.get(repoId(n.repo));
      if (repoNode) repoNode.weight += n.weight;
    }
  }

  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    repos: repos.map((r) => r.name),
    source: 'scanner',
    warnings,
  };
}
