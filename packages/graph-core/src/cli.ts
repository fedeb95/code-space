// Uso: code-space-graph <cartella-repo> [altre cartelle…] [--out grafo.json]
// Costruisce il grafo di uno o più repository Java senza IDE. Utile per test,
// per confrontare il risultato con l'adattatore IntelliJ e, in futuro, per il server MCP.

import * as fs from 'fs';
import * as path from 'path';
import { buildGraph, RepoInput } from './index';

const SKIP = new Set(['node_modules', 'target', 'build', 'out', 'bin', '.gradle', '.git', 'generated']);

function readRepo(dir: string): RepoInput {
  const files: RepoInput['files'] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(p);
      } else if (e.name.endsWith('.java')) {
        files.push({ uri: 'file://' + path.resolve(p), text: fs.readFileSync(p, 'utf8') });
      }
    }
  };
  walk(dir);
  return { name: path.basename(path.resolve(dir)), files };
}

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : undefined;
if (!args.length) {
  console.error('Uso: code-space-graph <cartella-repo> [altre…] [--out grafo.json]');
  process.exit(1);
}
const graph = buildGraph(args.map(readRepo));
const json = JSON.stringify(graph);
if (out) {
  fs.writeFileSync(out, json);
  const cross = graph.edges.filter((e) => e.crossRepo).length;
  console.error(`${graph.nodes.length} nodi, ${graph.edges.length} legami (${cross} tra repository) → ${out}`);
} else {
  process.stdout.write(json);
}
