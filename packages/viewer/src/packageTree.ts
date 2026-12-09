// I package Java hanno nomi gerarchici (com.acme.core.model), ma il grafo li
// riceve come lista piatta: in un repository grande diventano centinaia di nodi
// allo stesso livello. Qui li trasformo in un albero, come la vista "compact
// middle packages" degli IDE:
// - un package diventa figlio del package (reale o intermedio) che lo contiene;
// - i livelli intermedi che non contengono classi e hanno un solo figlio si
//   fondono con il figlio (com → acme → core diventa "com.acme.core");
// - un livello intermedio unico sotto il repository sparisce del tutto.
// I nodi intermedi creati qui hanno id "pv:<repo>:<prefisso>" ed esistono solo nel viewer.

import type { CodeGraph, CodeNode } from '@code-space/protocol';

interface Trie {
  prefix: string;
  children: Map<string, Trie>;
  pkg?: CodeNode;
}

export const virtualPackageId = (repo: string, prefix: string) => `pv:${repo}:${prefix}`;
export const isVirtualPackage = (id: string) => id.startsWith('pv:');

export function withPackageTree(graph: CodeGraph): CodeGraph {
  const nodes = graph.nodes.map((n) => ({ ...n }));
  const extra: CodeNode[] = [];

  for (const repo of graph.repos) {
    const repoId = `r:${repo}`;
    const root: Trie = { prefix: '', children: new Map() };
    const defaults: CodeNode[] = [];
    for (const p of nodes) {
      if (p.kind !== 'package' || p.repo !== repo) continue;
      if (!p.fqn) {
        defaults.push(p);
        continue;
      }
      let t = root;
      for (const seg of p.fqn.split('.')) {
        let c = t.children.get(seg);
        if (!c) {
          c = { prefix: t.prefix ? `${t.prefix}.${seg}` : seg, children: new Map() };
          t.children.set(seg, c);
        }
        t = c;
      }
      t.pkg = p;
    }

    const compress = (t: Trie) => {
      while (!t.pkg && t.children.size === 1) t = t.children.values().next().value!;
      return t;
    };
    const relative = (prefix: string, parentPrefix: string) =>
      parentPrefix && prefix.startsWith(parentPrefix + '.') ? prefix.slice(parentPrefix.length + 1) : prefix;

    const place = (start: Trie, parentId: string, parentPrefix: string) => {
      const t = compress(start);
      const label = relative(t.prefix, parentPrefix);
      let id: string;
      if (t.pkg) {
        id = t.pkg.id;
        t.pkg.parent = parentId;
        t.pkg.name = label;
      } else {
        id = virtualPackageId(repo, t.prefix);
        extra.push({ id, kind: 'package', name: label, fqn: t.prefix, parent: parentId, repo, weight: 0 });
      }
      for (const c of t.children.values()) place(c, id, t.prefix);
    };

    const top = compress(root);
    if (top.pkg) place(top, repoId, '');
    else for (const c of top.children.values()) place(c, repoId, top.prefix);
    for (const d of defaults) {
      d.parent = repoId;
      d.name = '(default)';
    }
  }

  // Peso di un package = le sue classi + i sottopackage, così la dimensione dice quanto contiene.
  const all = [...nodes, ...extra];
  const kids = new Map<string, CodeNode[]>();
  for (const n of all) {
    if (n.kind !== 'package' || !n.parent) continue;
    const list = kids.get(n.parent) ?? [];
    list.push(n);
    kids.set(n.parent, list);
  }
  const total = (n: CodeNode): number => {
    let w = n.weight;
    for (const c of kids.get(n.id) ?? []) w += total(c);
    return w;
  };
  const totals = new Map<string, number>();
  for (const n of all) if (n.kind === 'package') totals.set(n.id, total(n));
  for (const n of all) if (n.kind === 'package') n.weight = totals.get(n.id)!;

  return { ...graph, nodes: all };
}
