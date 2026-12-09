// Una "skin" decide solo l'aspetto: forme dei nodi, involucri dei contenitori
// e colori dei legami. Layout, navigazione e dati restano nel motore (main.ts),
// così aggiungere una skin diversa (sistema solare, molecole…) non tocca il resto.

import * as THREE from 'three';
import SpriteText from 'three-spritetext';
import type { CodeNode, EdgeKind, NodeKind } from '@code-space/protocol';

export interface NodeVisual {
  object: THREE.Object3D;
  /** Materiali da sfumare quando il nodo è fuori fuoco. */
  materials: THREE.Material[];
  label: SpriteText;
}

export interface HullVisual {
  object: THREE.Object3D;
  label: SpriteText;
  /** Porta l'involucro a raggio 1 → r. */
  setRadius(r: number): void;
}

export interface Skin {
  name: string;
  nodeRadius(n: CodeNode): number;
  /** `ghost`: nodo esterno al componente in cui si è entrati, disegnato in tono minore. */
  createNode(n: CodeNode, color: string, expandable: boolean, textColor: string, ghost?: boolean): NodeVisual;
  createHull(n: CodeNode, color: string, textColor: string): HullVisual;
  edgeColor(kind: EdgeKind): string;
}

const EDGE_COLORS: Record<EdgeKind, string> = {
  uses: '#8b96a8',
  extends: '#f0a030',
  implements: '#b07cf0',
  calls: '#2ec4b6',
};

const RADIUS: Record<NodeKind, [base: number, k: number, max: number]> = {
  repo: [7, 0.9, 24],
  package: [3.2, 0.55, 14],
  class: [2.2, 0.45, 9],
  interface: [2.2, 0.45, 9],
  enum: [2.2, 0.45, 9],
  record: [2.2, 0.45, 9],
  annotation: [2, 0.4, 7],
  method: [1.1, 0.25, 3.2],
};

function geometryFor(kind: NodeKind, r: number): THREE.BufferGeometry {
  switch (kind) {
    case 'repo': return new THREE.IcosahedronGeometry(r, 0);
    case 'package': return new THREE.DodecahedronGeometry(r, 0);
    case 'class': return new THREE.BoxGeometry(r * 1.5, r * 1.5, r * 1.5);
    case 'interface': return new THREE.OctahedronGeometry(r * 1.15, 0);
    case 'enum': return new THREE.TetrahedronGeometry(r * 1.25, 0);
    case 'record': return new THREE.CylinderGeometry(r * 0.8, r * 0.8, r * 1.6, 10);
    case 'annotation': return new THREE.TorusGeometry(r * 0.8, r * 0.3, 8, 16);
    case 'method': return new THREE.SphereGeometry(r, 10, 8);
  }
}

export const abstractSkin: Skin = {
  name: 'Forme astratte',

  nodeRadius(n) {
    const [base, k, max] = RADIUS[n.kind];
    return Math.min(max, base + Math.cbrt(Math.max(1, n.weight)) * k);
  },

  createNode(n, color, expandable, textColor, ghost = false) {
    // un nodo esterno è solo un riferimento: piccolo, anche se è un intero repository
    const r = ghost ? Math.min(this.nodeRadius(n), 5) : this.nodeRadius(n);
    const group = new THREE.Group();
    const material = new THREE.MeshLambertMaterial({ color, transparent: true, opacity: ghost ? 0.4 : 0.95, flatShading: true, wireframe: ghost });
    const geo = geometryFor(n.kind, r);
    group.add(new THREE.Mesh(geo, material));
    const materials: THREE.Material[] = [material];

    // I contenitori che si possono aprire hanno gli spigoli in evidenza.
    if (expandable && !ghost) {
      const lineMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 });
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), lineMat);
      edges.scale.setScalar(1.04);
      group.add(edges);
      materials.push(lineMat);
    }

    const label = new SpriteText(ghost ? `↗ ${n.name}` : n.name, n.kind === 'method' ? 1.6 : n.kind === 'package' || n.kind === 'repo' ? 3.2 : 2.4, textColor);
    label.fontFace = 'system-ui, sans-serif';
    label.position.set(0, r + (n.kind === 'method' ? 1.6 : 3), 0);
    label.material.depthWrite = false;
    group.add(label);
    return { object: group, materials, label };
  },

  createHull(n, color, textColor) {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: n.kind === 'repo' ? 0.06 : 0.1, depthWrite: false });
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), mat);
    group.add(shell);
    const label = new SpriteText(n.kind === 'repo' ? `⧉ ${n.name}` : n.name, n.kind === 'repo' ? 6 : 3.6, textColor);
    label.fontFace = 'system-ui, sans-serif';
    label.material.depthWrite = false;
    label.material.opacity = 0.85;
    group.add(label);
    return {
      object: group,
      label,
      setRadius(r: number) {
        shell.scale.setScalar(r);
        label.position.set(0, r + 3, 0);
      },
    };
  },

  edgeColor(kind) {
    return EDGE_COLORS[kind];
  },
};
