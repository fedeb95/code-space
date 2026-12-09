import * as fs from 'fs';
import * as path from 'path';
import { strict as assert } from 'assert';
import { buildGraph, RepoInput, scanJava } from '../src';

const root = path.join(__dirname, '..', 'test', 'fixtures');
const ID_CONVENTION = /^(r:[^:]+|p:[^:]+:.*|t:[^:]+:.+|m:t:[^:]+:.+#.+@\d+)$/;

function readRepo(name: string): RepoInput {
  const files: RepoInput['files'] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.java')) files.push({ uri: `file://${p}`, text: fs.readFileSync(p, 'utf8') });
    }
  };
  walk(path.join(root, name));
  return { name, files };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const graph = buildGraph([readRepo('shop-core'), readRepo('shop-api')]);
const node = (fqn: string, kind?: string) => {
  const n = graph.nodes.find((x) => x.fqn === fqn && (!kind || x.kind === kind));
  assert.ok(n, `nodo mancante: ${fqn}`);
  return n!;
};
const edge = (from: string, to: string, kind: string) =>
  graph.edges.find((e) => e.source === node(from).id && e.target === node(to).id && e.kind === kind);

test('scanner: commenti e stringhe non creano tipi', () => {
  const f = scanJava(fs.readFileSync(path.join(root, 'shop-core/src/main/java/com/acme/core/model/Order.java'), 'utf8'));
  assert.deepEqual(f.types.map((t) => t.path), ['Order', 'Order.Status']);
  assert.equal(f.pkg, 'com.acme.core.model');
});

test('scanner: metodi, costruttori, niente costanti enum né lambda', () => {
  const f = scanJava(fs.readFileSync(path.join(root, 'shop-core/src/main/java/com/acme/core/model/Order.java'), 'utf8'));
  assert.deepEqual(f.types[0].methods.map((m) => m.name), ['Order', 'pay', 'describe', 'compareTo']);
  assert.deepEqual(f.types[1].methods.map((m) => m.name), ['Status', 'code']);
  const pay = f.types[0].methods[1];
  assert.ok(pay.endLine > pay.line, 'il metodo pay ha un intervallo di righe');
});

test('scanner: classi anonime non aggiungono metodi al tipo esterno', () => {
  const f = scanJava(fs.readFileSync(path.join(root, 'shop-core/src/main/java/com/acme/core/service/DefaultOrderService.java'), 'utf8'));
  assert.deepEqual(f.types[0].methods.map((m) => m.name), ['create', 'pay', 'log']);
});

test('gerarchia repo > package > tipo > tipo annidato > metodo', () => {
  const status = node('com.acme.core.model.Order.Status');
  assert.equal(status.kind, 'enum');
  assert.equal(status.parent, node('com.acme.core.model.Order').id);
  assert.equal(node('com.acme.core.model.Order').parent, node('com.acme.core.model', 'package').id);
  assert.equal(node('com.acme.core.model', 'package').parent, 'r:shop-core');
  assert.equal(node('com.acme.core.model.Customer').kind, 'record');
  assert.equal(node('com.acme.core.service.OrderService').kind, 'interface');
});

test('legami extends e implements', () => {
  assert.ok(edge('com.acme.core.model.Order', 'com.acme.core.model.Entity', 'extends'));
  assert.ok(edge('com.acme.core.service.DefaultOrderService', 'com.acme.core.service.OrderService', 'implements'));
  assert.ok(!edge('com.acme.core.model.Order', 'com.acme.core.model.Entity', 'uses'), 'niente uses duplicato');
});

test('uses tramite import esplicito, wildcard e stesso package', () => {
  assert.ok(edge('com.acme.core.service.OrderService', 'com.acme.core.model.Order', 'uses'));
  assert.ok(edge('com.acme.core.service.DefaultOrderService', 'com.acme.core.model.Customer', 'uses'));
  assert.ok(edge('com.acme.core.model.Order', 'com.acme.core.model.Customer', 'uses'));
});

test('legami tra repository diversi', () => {
  const e1 = edge('com.acme.api.OrderController', 'com.acme.core.service.OrderService', 'uses');
  const e2 = edge('com.acme.api.OrderController', 'com.acme.core.model.Order', 'uses');
  const e3 = edge('com.acme.api.dto.OrderDto', 'com.acme.core.model.Order', 'uses');
  assert.ok(e1 && e1.crossRepo);
  assert.ok(e2 && e2.crossRepo);
  assert.ok(e3 && e3.crossRepo);
  const inner = edge('com.acme.core.model.Order', 'com.acme.core.model.Customer', 'uses');
  assert.equal(inner!.crossRepo, false);
});

test('pesi aggregati', () => {
  assert.ok(node('com.acme.core.model', 'package').weight > node('com.acme.core.model.Customer').weight);
  assert.ok(graph.nodes.find((n) => n.id === 'r:shop-core')!.weight > 0);
  assert.deepEqual(graph.warnings, []);
});

test('ogni id rispetta la convenzione del protocollo', () => {
  for (const n of graph.nodes) assert.match(n.id, ID_CONVENTION, n.id);
  assert.equal(graph.source, 'scanner');
});

console.log(`\n${passed} test superati · ${graph.nodes.length} nodi, ${graph.edges.length} legami`);
