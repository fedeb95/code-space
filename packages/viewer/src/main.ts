// Motore della vista 3D: stato di espansione, archi aggregati, selezione e navigazione.

import ForceGraph3D, { ForceGraph3DInstance, NodeObject, LinkObject } from '3d-force-graph';
import * as THREE from 'three';
import type { CodeEdge, CodeGraph, CodeNode, EdgeKind, ToWebview, ViewerState } from '@code-space/protocol';
import { abstractSkin, HullVisual, NodeVisual, Skin } from './skin';
import { createHost } from './host';

// ---------- tipi ----------

interface VNode extends NodeObject {
  id: string;
  data: CodeNode;
  visual?: NodeVisual;
}

interface VLink extends LinkObject<VNode> {
  key: string;
  kind: EdgeKind;
  count: number;
  crossRepo: boolean;
  /** Legame invisibile metodo → tipo, serve solo a tenere i metodi vicini al loro tipo. */
  structural?: boolean;
}

// ---------- stato ----------

const host = createHost();
const skin: Skin = abstractSkin;
const REPO_COLORS = ['#5b8def', '#e0794a', '#3fb58f', '#c062c9', '#d6b23a', '#4fb3d9', '#e05a7a', '#8fae3c'];
const KIND_LABEL: Record<string, string> = {
  repo: 'repository', package: 'package', class: 'classe', interface: 'interfaccia', enum: 'enum',
  record: 'record', annotation: 'annotazione', method: 'metodo',
};
const EDGE_LABEL: Record<EdgeKind, string> = { uses: 'usa', extends: 'estende', implements: 'implementa', calls: 'chiama' };
const CURVE: Record<EdgeKind, number> = { uses: 0, extends: 0.1, implements: 0.16, calls: 0.22 };

let graph: CodeGraph = { nodes: [], edges: [], repos: [], warnings: [] };
const byId = new Map<string, CodeNode>();
const children = new Map<string, string[]>();
const callEdges = new Map<string, CodeEdge[]>();
const vnodes = new Map<string, VNode>();
const hulls = new Map<string, HullVisual>();
const saved: ViewerState | undefined = host.getState();
const expanded = new Set<string>(saved?.expanded ?? []);
let selected: string | null = saved?.selected ?? null;
let visibleKinds = new Set<EdgeKind>(saved?.kinds ?? ['uses', 'extends', 'implements', 'calls']);
let isolate = saved?.isolate ?? false;
let neighbors = new Set<string>();
let currentLinks: VLink[] = [];
let shownIds = new Set<string>();
let firstGraph = !saved;
let fitPending = false;

const css = getComputedStyle(document.body);
const cssVar = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
const textColor = cssVar('--vscode-editor-foreground', '#d4d4d4');
const bgColor = cssVar('--vscode-editor-background', '#1e1e1e');

// ---------- DOM ----------

const app = document.getElementById('app')!;
app.innerHTML = `
  <div id="graph"></div>
  <header id="bar">
    <div id="search-wrap">
      <input id="search" type="text" placeholder="Cerca classe, metodo, package…  ( / )" autocomplete="off" spellcheck="false">
      <ul id="results" hidden></ul>
    </div>
    <nav id="crumbs" aria-label="Percorso"></nav>
    <div class="spacer"></div>
    <button id="btn-isolate" title="Mostra solo la selezione e i suoi vicini (I)">Solo vicini</button>
    <button id="btn-collapse" title="Comprimi tutto">Comprimi</button>
    <button id="btn-fit" title="Inquadra tutto">Inquadra</button>
    <button id="btn-refresh" title="Ricostruisci il grafo">Aggiorna</button>
  </header>
  <aside id="details" hidden></aside>
  <section id="legend"></section>
  <footer id="status">Avvio…</footer>
`;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const searchEl = $<HTMLInputElement>('search');
const resultsEl = $<HTMLUListElement>('results');
const crumbsEl = $('crumbs');
const detailsEl = $('details');
const legendEl = $('legend');
const statusEl = $('status');

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------- grafo 3D ----------

const Graph = new ForceGraph3D($('graph'), { controlType: 'orbit' }) as unknown as ForceGraph3DInstance<VNode, VLink>;
Graph.backgroundColor(bgColor)
  .showNavInfo(false)
  .nodeId('id')
  .nodeThreeObject((n: VNode) => {
    const visual = skin.createNode({ ...n.data, name: displayName(n.data) }, repoColor(n.data.repo), isExpandable(n.id), textColor);
    n.visual = visual;
    return visual.object;
  })
  .nodeLabel((n: VNode) => tooltip(n.data))
  .linkColor((l: VLink) => linkColor(l))
  .linkWidth((l: VLink) => linkWidth(l))
  .linkCurvature((l: VLink) => CURVE[l.kind])
  .linkDirectionalArrowLength(3.5)
  .linkDirectionalArrowRelPos(1)
  .linkDirectionalArrowColor((l: VLink) => linkColor(l))
  .linkDirectionalParticles((l: VLink) => linkParticles(l))
  .linkDirectionalParticleWidth(1.6)
  .linkDirectionalParticleSpeed(0.006)
  .linkLabel((l: VLink) => linkTooltip(l))
  .nodeVisibility((n: VNode) => !isolate || !selected || inFocus(n.id))
  .linkVisibility((l: VLink) => !l.structural && (!isolate || !selected || linkFocused(l)))
  .onNodeClick((n: VNode) => onNodeClick(n))
  .onNodeRightClick((n: VNode) => goUp(n.id))
  .onBackgroundClick(() => select(null))
  .onEngineTick(() => updateHulls())
  .onNodeDrag(() => updateHulls())
  .onEngineStop(() => {
    if (fitPending) {
      fitPending = false;
      Graph.zoomToFit(700, 60);
    }
  })
  .cooldownTime(4000);

(Graph.d3Force('charge') as any).strength((n: VNode) => (n.data.kind === 'method' ? -12 : -90));
(Graph.d3Force('link') as any)
  .distance((l: VLink) => (l.structural ? 9 : l.kind === 'calls' ? 18 : 48))
  .strength((l: VLink) => (l.structural ? 0.9 : 0.25));
Graph.d3Force('cluster', clusterForce() as any);

window.addEventListener('resize', () => Graph.width(window.innerWidth).height(window.innerHeight));

/** Tiene vicini i nodi con lo stesso contenitore, così package e classi restano raggruppati. */
function clusterForce() {
  let nodes: VNode[] = [];
  let index = new Map<string, VNode>();
  const force = (alpha: number) => {
    // un metodo resta attaccato al suo tipo, che è visibile insieme a lui
    for (const n of nodes) {
      const p = n.data.parent ? index.get(n.data.parent) : undefined;
      if (!p) continue;
      const k = 0.5 * alpha;
      n.vx = (n.vx ?? 0) + ((p.x ?? 0) - (n.x ?? 0)) * k;
      n.vy = (n.vy ?? 0) + ((p.y ?? 0) - (n.y ?? 0)) * k;
      n.vz = (n.vz ?? 0) + ((p.z ?? 0) - (n.z ?? 0)) * k;
    }
    const groups = new Map<string, { x: number; y: number; z: number; n: number }>();
    for (const n of nodes) {
      const key = n.data.parent;
      if (!key) continue;
      const g = groups.get(key) ?? { x: 0, y: 0, z: 0, n: 0 };
      g.x += n.x ?? 0; g.y += n.y ?? 0; g.z += n.z ?? 0; g.n++;
      groups.set(key, g);
    }
    for (const n of nodes) {
      const g = n.data.parent ? groups.get(n.data.parent) : undefined;
      if (!g || g.n < 2 || index.has(n.data.parent!)) continue;
      const k = 0.35 * alpha;
      n.vx = (n.vx ?? 0) + (g.x / g.n - (n.x ?? 0)) * k;
      n.vy = (n.vy ?? 0) + (g.y / g.n - (n.y ?? 0)) * k;
      n.vz = (n.vz ?? 0) + (g.z / g.n - (n.z ?? 0)) * k;
    }
  };
  force.initialize = (ns: VNode[]) => {
    nodes = ns;
    index = new Map(ns.map((n) => [n.id, n]));
  };
  return force;
}

// ---------- gerarchia ----------

const isContainerKind = (n: CodeNode) => n.kind === 'repo' || n.kind === 'package';
const isTypeKind = (n: CodeNode) => !isContainerKind(n) && n.kind !== 'method';
const isExpandable = (id: string) => (children.get(id)?.length ?? 0) > 0;

function chain(id: string): CodeNode[] {
  const out: CodeNode[] = [];
  let cur = byId.get(id);
  while (cur) {
    out.unshift(cur);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return out;
}

/**
 * Il nodo visibile che rappresenta `id`: repo e package aperti lasciano il posto
 * ai figli; un tipo aperto resta visibile e mostra anche i suoi metodi.
 */
function representative(id: string): string {
  const c = chain(id);
  for (let i = 0; i < c.length; i++) {
    const n = c[i];
    const last = i === c.length - 1;
    if (expanded.has(n.id) && (isContainerKind(n) || !last)) continue;
    return n.id;
  }
  // un repository o package aperto non è più un nodo: lo rappresentano i suoi figli
  return '';
}

/** Nelle etichette 3D un package mostra solo l'ultimo segmento; il nome intero è nel tooltip. */
function displayName(n: CodeNode) {
  return n.kind === 'package' ? n.name.split('.').pop() || n.name : n.name;
}

function repoColor(repo: string) {
  const i = Math.max(0, graph.repos.indexOf(repo));
  return REPO_COLORS[i % REPO_COLORS.length];
}

// ---------- vista ----------

function allEdges(): CodeEdge[] {
  const out = [...graph.edges];
  for (const list of callEdges.values()) out.push(...list);
  return out;
}

function rebuildView() {
  const shown: VNode[] = [];
  for (const n of graph.nodes) {
    if (representative(n.id) !== n.id) continue;
    let v = vnodes.get(n.id);
    if (!v) {
      v = { id: n.id, data: n };
      // i nuovi nodi nascono vicino al loro contenitore
      const parentV = n.parent ? nearestPlaced(n.parent) : undefined;
      if (parentV) {
        v.x = (parentV.x ?? 0) + (Math.random() - 0.5) * 12;
        v.y = (parentV.y ?? 0) + (Math.random() - 0.5) * 12;
        v.z = (parentV.z ?? 0) + (Math.random() - 0.5) * 12;
      }
      vnodes.set(n.id, v);
    }
    shown.push(v);
  }
  shownIds = new Set(shown.map((v) => v.id));

  const agg = new Map<string, VLink>();
  for (const e of allEdges()) {
    if (!visibleKinds.has(e.kind)) continue;
    const s = representative(e.source);
    const t = representative(e.target);
    if (s === t || !shownIds.has(s) || !shownIds.has(t)) continue;
    const key = `${s}|${t}|${e.kind}`;
    const l = agg.get(key);
    if (l) {
      l.count++;
      l.crossRepo ||= e.crossRepo;
    } else {
      agg.set(key, { key, source: s, target: t, kind: e.kind, count: 1, crossRepo: e.crossRepo });
    }
  }
  currentLinks = [...agg.values()];
  const structural: VLink[] = [];
  for (const v of shown) {
    if (v.data.kind === 'method' && v.data.parent && shownIds.has(v.data.parent)) {
      structural.push({ key: `s:${v.id}`, source: v.data.parent, target: v.id, kind: 'uses', count: 0, crossRepo: false, structural: true });
    }
  }
  if (selected && !shownIds.has(selected)) selected = representative(selected);
  if (selected && !shownIds.has(selected)) selected = null;
  computeNeighbors();
  Graph.graphData({ nodes: shown, links: [...currentLinks, ...structural] });
  applyFocus();
  renderLegend();
  renderDetails();
  save();
}

function nearestPlaced(id: string): VNode | undefined {
  let cur: string | undefined = id;
  while (cur) {
    const v = vnodes.get(cur);
    if (v && v.x !== undefined) return v;
    cur = byId.get(cur)?.parent;
  }
  return undefined;
}

const endpointId = (x: VLink['source']) => (typeof x === 'object' && x ? (x as VNode).id : String(x));
const touches = (l: VLink, id: string) => endpointId(l.source) === id || endpointId(l.target) === id;
const inFocus = (id: string) => id === selected || neighbors.has(id);
/** Un legame è "a fuoco" se tocca la selezione o unisce due nodi a fuoco (es. chiamate tra i metodi del tipo aperto). */
const linkFocused = (l: VLink) => !!selected && (touches(l, selected) || (inFocus(endpointId(l.source)) && inFocus(endpointId(l.target))));

function computeNeighbors() {
  neighbors = new Set();
  if (!selected) return;
  for (const l of currentLinks) {
    if (endpointId(l.source) === selected) neighbors.add(endpointId(l.target));
    if (endpointId(l.target) === selected) neighbors.add(endpointId(l.source));
  }
  // anche il contenimento conta: i metodi di un tipo aperto e il tipo che li contiene
  for (const id of children.get(selected) ?? []) if (shownIds.has(id)) neighbors.add(id);
  const parent = byId.get(selected)?.parent;
  if (parent && shownIds.has(parent)) neighbors.add(parent);
}

function linkColor(l: VLink) {
  const base = skin.edgeColor(l.kind);
  if (!selected || linkFocused(l)) return base;
  return mix(base, bgColor, 0.8);
}
function linkWidth(l: VLink) {
  const w = 0.2 + Math.log2(1 + l.count) * 0.3 + (l.crossRepo ? 0.25 : 0);
  return selected && linkFocused(l) ? w + 0.35 : w;
}
function linkParticles(l: VLink) {
  if (l.structural) return 0;
  if (selected && linkFocused(l)) return 3;
  return l.crossRepo ? 1 : 0;
}

function mix(a: string, b: string, t: number) {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b.startsWith('#') ? b : '#1e1e1e');
  return '#' + ca.lerp(cb, t).getHexString();
}

function applyFocus() {
  const many = currentLinks.length > 400 || vnodes.size > 350;
  for (const v of vnodes.values()) {
    if (!v.visual) continue;
    const focused = !selected || v.id === selected || neighbors.has(v.id);
    for (const m of v.visual.materials) (m as THREE.Material & { opacity: number }).opacity = focused ? 0.95 : 0.12;
    // con molti nodi le etichette dei metodi compaiono solo attorno alla selezione
    const quiet = many && v.data.kind === 'method' && !(v.id === selected || neighbors.has(v.id));
    v.visual.label.visible = focused && !quiet;
  }
  // riapplicare gli accessor forza l'aggiornamento di colori e particelle
  Graph.linkColor(Graph.linkColor())
    .linkWidth(Graph.linkWidth())
    .linkDirectionalParticles(Graph.linkDirectionalParticles())
    .nodeVisibility(Graph.nodeVisibility())
    .linkVisibility(Graph.linkVisibility());
  $('btn-isolate').classList.toggle('on', isolate);
}

// ---------- involucri dei contenitori aperti ----------

function updateHulls() {
  const scene = Graph.scene();
  const groups = new Map<string, VNode[]>();
  for (const v of (Graph.graphData().nodes as VNode[])) {
    let p = v.data.parent;
    while (p) {
      const pn = byId.get(p);
      if (pn && isContainerKind(pn) && expanded.has(p)) {
        const list = groups.get(p) ?? [];
        list.push(v);
        groups.set(p, list);
      }
      p = pn?.parent;
    }
  }
  for (const [id, hull] of hulls) {
    if (!groups.has(id)) {
      scene.remove(hull.object);
      hulls.delete(id);
    }
  }
  for (const [id, members] of groups) {
    let hull = hulls.get(id);
    if (!hull) {
      const n = byId.get(id)!;
      hull = skin.createHull(n, repoColor(n.repo), textColor);
      hulls.set(id, hull);
      scene.add(hull.object);
    }
    let cx = 0, cy = 0, cz = 0;
    for (const m of members) { cx += m.x ?? 0; cy += m.y ?? 0; cz += m.z ?? 0; }
    cx /= members.length; cy /= members.length; cz /= members.length;
    let r = 0;
    for (const m of members) {
      const d = Math.hypot((m.x ?? 0) - cx, (m.y ?? 0) - cy, (m.z ?? 0) - cz) + skin.nodeRadius(m.data);
      if (d > r) r = d;
    }
    const pad = byId.get(id)!.kind === 'repo' ? 14 : 7;
    hull.object.position.set(cx, cy, cz);
    hull.setRadius(r + pad);
    const dim = isolate && selected && !members.some((m) => m.id === selected || neighbors.has(m.id));
    hull.object.visible = !dim;
  }
}

// ---------- interazione ----------

let lastClick = { id: '', time: 0 };
function onNodeClick(n: VNode) {
  const now = Date.now();
  const double = lastClick.id === n.id && now - lastClick.time < 350;
  lastClick = { id: n.id, time: now };
  if (double) {
    if (isExpandable(n.id)) toggle(n.id);
    else open(n.id);
    return;
  }
  select(n.id);
}

function select(id: string | null, fly = false) {
  selected = id;
  computeNeighbors();
  applyFocus();
  renderDetails();
  save();
  if (fly && id) setTimeout(() => flyTo(id), 60);
}

function toggle(id: string) {
  if (expanded.has(id)) collapse(id);
  else expand(id);
}

function expand(id: string) {
  const n = byId.get(id);
  if (!n || !isExpandable(id)) return;
  expanded.add(id);
  if (isTypeKind(n) && !callEdges.has(id) && visibleKinds.has('calls')) host.post({ type: 'loadCalls', typeId: id });
  if (isContainerKind(n)) {
    // il primo figlio eredita la selezione, così il fuoco non si perde
    selected = selected === id ? null : selected;
  }
  rebuildView();
}

function collapse(id: string) {
  for (const e of [...expanded]) if (e === id || chain(e).some((c) => c.id === id)) expanded.delete(e);
  selected = id;
  rebuildView();
}

/** Risale di un livello: chiude il contenitore del nodo. */
function goUp(id: string) {
  const n = byId.get(id);
  if (!n) return;
  if (isTypeKind(n) && expanded.has(id)) return collapse(id);
  if (n.parent) collapse(n.parent);
}

function open(id: string) {
  const n = byId.get(id);
  if (n?.uri) host.post({ type: 'open', id });
}

/** Apre i contenitori necessari, seleziona il nodo e ci vola sopra. */
function reveal(id: string) {
  const c = chain(id);
  if (!c.length) return;
  for (const n of c.slice(0, -1)) expanded.add(n.id);
  rebuildView();
  select(representative(id));
  setTimeout(() => flyTo(representative(id)), 450);
}

function flyTo(id: string) {
  const v = vnodes.get(id);
  if (!v || v.x === undefined) return;
  const dist = 70 + skin.nodeRadius(v.data) * 6;
  const len = Math.hypot(v.x ?? 0, v.y ?? 0, v.z ?? 0) || 1;
  const k = 1 + dist / len;
  Graph.cameraPosition({ x: (v.x ?? 0) * k, y: (v.y ?? 0) * k, z: (v.z ?? 0) * k || dist }, { x: v.x ?? 0, y: v.y ?? 0, z: v.z ?? 0 }, 900);
}

// ---------- pannelli ----------

function tooltip(n: CodeNode) {
  const extra = n.kind === 'package' || n.kind === 'repo' ? `${children.get(n.id)?.length ?? 0} elementi` : `${n.weight} righe`;
  return `<div class="tip"><b>${esc(n.name)}</b> <span class="muted">${KIND_LABEL[n.kind]} · ${esc(n.repo)}</span><br><span class="mono">${esc(n.fqn)}</span><br><span class="muted">${extra}</span></div>`;
}

function linkTooltip(l: VLink) {
  const s = byId.get(endpointId(l.source));
  const t = byId.get(endpointId(l.target));
  const cross = l.crossRepo ? ' · tra repository' : '';
  return `<div class="tip">${esc(s?.name ?? '')} <b>${EDGE_LABEL[l.kind]}</b> ${esc(t?.name ?? '')}<br><span class="muted">${l.count} riferimenti${cross}</span></div>`;
}

function renderCrumbs() {
  if (!selected) {
    crumbsEl.innerHTML = `<span class="muted">${graph.repos.length} repository</span>`;
    return;
  }
  crumbsEl.innerHTML = chain(selected)
    .map((n) => `<button class="crumb" data-id="${esc(n.id)}" title="Torna a questo livello">${esc(n.name)}</button>`)
    .join('<span class="sep">›</span>');
}
crumbsEl.addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('.crumb')?.dataset.id;
  if (!id) return;
  const n = byId.get(id)!;
  if (expanded.has(id) && (isContainerKind(n) || isTypeKind(n))) collapse(id);
  else select(representative(id), true);
});

function renderDetails() {
  renderCrumbs();
  if (!selected || !byId.has(selected)) {
    detailsEl.hidden = true;
    return;
  }
  const n = byId.get(selected)!;
  const out = new Map<EdgeKind, VLink[]>();
  const inc = new Map<EdgeKind, VLink[]>();
  for (const l of currentLinks) {
    if (endpointId(l.source) === selected) (out.get(l.kind) ?? out.set(l.kind, []).get(l.kind)!).push(l);
    if (endpointId(l.target) === selected) (inc.get(l.kind) ?? inc.set(l.kind, []).get(l.kind)!).push(l);
  }
  const list = (m: Map<EdgeKind, VLink[]>, dir: 'out' | 'in') =>
    [...m.entries()]
      .map(([kind, links]) => {
        const items = links
          .sort((a, b) => b.count - a.count)
          .map((l) => {
            const other = byId.get(endpointId(dir === 'out' ? l.target : l.source))!;
            return `<li><button class="jump" data-id="${esc(other.id)}"><i class="shape s-${other.kind}" style="--c:${repoColor(other.repo)}"></i>${esc(other.name)}${l.crossRepo ? '<span class="badge">altro repo</span>' : ''}<span class="count">${l.count}</span></button></li>`;
          })
          .join('');
        const title = dir === 'out' ? EDGE_LABEL[kind] : `${EDGE_LABEL[kind]} questo`;
        return `<h4><span class="swatch" style="background:${skin.edgeColor(kind)}"></span>${dir === 'out' ? title : 'chi ' + title}</h4><ul>${items}</ul>`;
      })
      .join('');
  const expandable = isExpandable(n.id);
  const isOpen = expanded.has(n.id);
  const calls = callEdges.get(n.id);
  detailsEl.hidden = false;
  detailsEl.innerHTML = `
    <div class="title"><i class="shape s-${n.kind}" style="--c:${repoColor(n.repo)}"></i><div><b>${esc(n.name)}</b><div class="muted">${KIND_LABEL[n.kind]} · ${esc(n.repo)}</div></div></div>
    <div class="mono small">${esc(n.fqn)}</div>
    <div class="actions">
      ${n.uri ? '<button id="a-open" title="Invio">Apri nel codice</button>' : ''}
      ${expandable ? `<button id="a-toggle" title="Spazio o doppio clic">${isOpen ? 'Chiudi' : 'Apri'}</button>` : ''}
      ${n.parent ? '<button id="a-up" title="Backspace o clic destro">Livello su</button>' : ''}
    </div>
    ${isTypeKind(n) && isOpen && !calls ? '<p class="muted small">Carico le chiamate dal language server…</p>' : ''}
    <div class="lists">
      ${out.size ? `<section><h3>In uscita</h3>${list(out, 'out')}</section>` : ''}
      ${inc.size ? `<section><h3>In entrata</h3>${list(inc, 'in')}</section>` : ''}
      ${!out.size && !inc.size ? '<p class="muted small">Nessun legame visibile a questo livello.</p>' : ''}
    </div>`;
  detailsEl.querySelector('#a-open')?.addEventListener('click', () => open(n.id));
  detailsEl.querySelector('#a-toggle')?.addEventListener('click', () => toggle(n.id));
  detailsEl.querySelector('#a-up')?.addEventListener('click', () => goUp(n.id));
  detailsEl.querySelectorAll<HTMLElement>('.jump').forEach((b) =>
    b.addEventListener('click', () => select(b.dataset.id!, true)),
  );
}

function renderLegend() {
  const shapes = (['package', 'class', 'interface', 'enum', 'record', 'annotation', 'method'] as const)
    .map((k) => `<span><i class="shape s-${k}" style="--c:var(--fg)"></i>${KIND_LABEL[k]}</span>`)
    .join('');
  const edges = (Object.keys(EDGE_LABEL) as EdgeKind[])
    .map(
      (k) =>
        `<label><input type="checkbox" data-kind="${k}" ${visibleKinds.has(k) ? 'checked' : ''}><span class="swatch" style="background:${skin.edgeColor(k)}"></span>${EDGE_LABEL[k]}</label>`,
    )
    .join('');
  const repos = graph.repos
    .map((r) => `<span><i class="dot" style="background:${repoColor(r)}"></i>${esc(r)}</span>`)
    .join('');
  legendEl.innerHTML = `
    <div class="row"><b>Forma</b>${shapes}</div>
    <div class="row"><b>Legami</b>${edges}<span class="muted">spessore = quanti · particelle = tra repository</span></div>
    <div class="row"><b>Colore</b>${repos}</div>`;
  legendEl.querySelectorAll<HTMLInputElement>('input[data-kind]').forEach((cb) =>
    cb.addEventListener('change', () => {
      const k = cb.dataset.kind as EdgeKind;
      if (cb.checked) visibleKinds.add(k);
      else visibleKinds.delete(k);
      rebuildView();
    }),
  );
}

// ---------- ricerca ----------

let results: CodeNode[] = [];
let active = 0;
function runSearch() {
  const q = searchEl.value.trim().toLowerCase();
  if (!q) {
    resultsEl.hidden = true;
    return;
  }
  const scored: [number, CodeNode][] = [];
  for (const n of graph.nodes) {
    const name = n.name.toLowerCase();
    const fqn = n.fqn.toLowerCase();
    let s = -1;
    if (name === q || name === q + '()') s = 0;
    else if (name.startsWith(q)) s = 1;
    else if (name.includes(q)) s = 2;
    else if (fqn.includes(q)) s = 3;
    if (s >= 0) scored.push([s + (n.kind === 'method' ? 0.5 : 0), n]);
  }
  results = scored.sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length).slice(0, 12).map((x) => x[1]);
  active = 0;
  renderResults();
}
function renderResults() {
  resultsEl.hidden = results.length === 0;
  resultsEl.innerHTML = results
    .map(
      (n, i) =>
        `<li class="${i === active ? 'active' : ''}" data-id="${esc(n.id)}"><i class="shape s-${n.kind}" style="--c:${repoColor(n.repo)}"></i><span>${esc(n.name)}</span><span class="muted small">${esc(n.kind === 'method' ? n.fqn.split('.').slice(-2, -1)[0] : n.fqn)} · ${esc(n.repo)}</span></li>`,
    )
    .join('');
}
function pick(n: CodeNode) {
  resultsEl.hidden = true;
  searchEl.value = '';
  searchEl.blur();
  reveal(n.id);
}
searchEl.addEventListener('input', runSearch);
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { active = Math.min(results.length - 1, active + 1); renderResults(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); renderResults(); e.preventDefault(); }
  else if (e.key === 'Enter' && results[active]) pick(results[active]);
  else if (e.key === 'Escape') { searchEl.value = ''; resultsEl.hidden = true; searchEl.blur(); }
});
resultsEl.addEventListener('mousedown', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('li')?.dataset.id;
  const n = id ? byId.get(id) : undefined;
  if (n) { e.preventDefault(); pick(n); }
});

// ---------- tastiera e pulsanti ----------

document.addEventListener('keydown', (e) => {
  if (e.target === searchEl || document.activeElement === searchEl) return;
  if (e.key === '/') { searchEl.focus(); e.preventDefault(); return; }
  if (e.key === 'Escape') { isolate = false; select(null); return; }
  if (e.key.toLowerCase() === 'i') { isolate = !isolate; applyFocus(); updateHulls(); save(); return; }
  if (!selected) return;
  if (e.key === 'Enter') open(selected);
  else if (e.key === ' ') { toggle(selected); e.preventDefault(); }
  else if (e.key === 'Backspace') { goUp(selected); e.preventDefault(); }
  else if (e.key.toLowerCase() === 'f') flyTo(selected);
});
$('btn-isolate').addEventListener('click', () => { isolate = !isolate; applyFocus(); updateHulls(); save(); });
$('btn-collapse').addEventListener('click', () => {
  expanded.clear();
  for (const r of graph.repos) expanded.add(`r:${r}`);
  selected = null;
  fitPending = true;
  rebuildView();
});
$('btn-fit').addEventListener('click', () => Graph.zoomToFit(600, 40));
$('btn-refresh').addEventListener('click', () => host.post({ type: 'refresh' }));

function save() {
  host.setState({ expanded: [...expanded], selected, kinds: [...visibleKinds], isolate });
}

// ---------- messaggi dall'estensione ----------

function setGraph(g: CodeGraph) {
  graph = g;
  byId.clear();
  children.clear();
  for (const n of g.nodes) {
    byId.set(n.id, n);
    if (n.parent) (children.get(n.parent) ?? children.set(n.parent, []).get(n.parent)!).push(n.id);
  }
  // nuovi oggetti, ma le posizioni dei nodi già noti restano dove erano
  const old = new Map(vnodes);
  vnodes.clear();
  for (const [id, v] of old) {
    const n = byId.get(id);
    if (n) vnodes.set(id, { id, data: n, x: v.x, y: v.y, z: v.z });
  }
  for (const e of [...expanded]) if (!byId.has(e)) expanded.delete(e);
  for (const k of [...callEdges.keys()]) if (!byId.has(k)) callEdges.delete(k);
  if (selected && !byId.has(selected)) selected = null;

  if (firstGraph) {
    // all'inizio: repository aperti (si vedono i package) se non sono troppi
    const packages = g.nodes.filter((n) => n.kind === 'package').length;
    for (const r of g.repos) if (packages <= 150 || g.repos.length === 1) expanded.add(`r:${r}`);
    firstGraph = false;
    fitPending = true;
    rebuildView();
  } else {
    rebuildView();
  }
}

window.addEventListener('message', (ev: MessageEvent<ToWebview>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'graph':
      setGraph(msg.graph);
      break;
    case 'calls':
      callEdges.set(msg.typeId, msg.edges);
      rebuildView();
      break;
    case 'reveal':
      if (byId.has(msg.id)) reveal(msg.id);
      break;
    case 'status':
      statusEl.textContent = msg.text;
      break;
  }
});

host.post({ type: 'ready' });
