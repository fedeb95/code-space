import { strict as assert } from 'assert';
import type { CodeGraph, CodeNode } from '@code-space/protocol';
import { withPackageTree } from '../src/packageTree';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const pkg = (repo: string, fqn: string, weight = 10): CodeNode => ({
  id: `p:${repo}:${fqn}`, kind: 'package', name: fqn || '(default)', fqn, parent: `r:${repo}`, repo, weight,
});
const repo = (name: string): CodeNode => ({ id: `r:${name}`, kind: 'repo', name, fqn: name, repo: name, weight: 0 });

const graph: CodeGraph = {
  repos: ['core', 'api', 'big'],
  edges: [],
  warnings: [],
  nodes: [
    repo('core'), pkg('core', 'com.acme.core.model'), pkg('core', 'com.acme.core.service'),
    repo('api'), pkg('api', 'com.acme.api'), pkg('api', 'com.acme.api.dto'),
    repo('big'), pkg('big', 'org.big.a.x'), pkg('big', 'org.big.a.y'), pkg('big', 'org.big.b.z.deep'), pkg('big', ''),
  ],
};
const tree = withPackageTree(graph);
const get = (id: string) => {
  const n = tree.nodes.find((x) => x.id === id);
  assert.ok(n, `nodo mancante: ${id}`);
  return n!;
};
const childrenOf = (id: string) => tree.nodes.filter((n) => n.parent === id).map((n) => n.name).sort();

test('un prefisso comune unico sparisce: i package stanno subito sotto il repository', () => {
  assert.deepEqual(childrenOf('r:core'), ['model', 'service']);
  assert.equal(get('p:core:com.acme.core.model').fqn, 'com.acme.core.model');
});

test('un package reale con sottopackage diventa il loro contenitore', () => {
  assert.deepEqual(childrenOf('r:api'), ['com.acme.api']);
  assert.equal(get('p:api:com.acme.api.dto').parent, 'p:api:com.acme.api');
  assert.equal(get('p:api:com.acme.api.dto').name, 'dto');
});

test('livelli intermedi virtuali e catene compresse', () => {
  assert.deepEqual(childrenOf('r:big'), ['(default)', 'a', 'b.z.deep']);
  assert.equal(get('pv:big:org.big.a').kind, 'package');
  assert.deepEqual(childrenOf('pv:big:org.big.a'), ['x', 'y']);
  assert.equal(get('p:big:org.big.b.z.deep').parent, 'r:big');
});

test('il peso di un package include i sottopackage', () => {
  assert.equal(get('pv:big:org.big.a').weight, 20);
  assert.equal(get('p:api:com.acme.api').weight, 20);
});

test('il grafo originale non cambia', () => {
  assert.equal(graph.nodes.find((n) => n.id === 'p:api:com.acme.api.dto')!.parent, 'r:api');
});

console.log(`\n${passed} test superati (albero dei package)`);
