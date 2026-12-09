// Protocollo comune a tutti gli IDE: modello del grafo, convenzioni sugli id
// e messaggi tra l'IDE (host) e la vista 3D (viewer).
// Nessuna dipendenza da un IDE. Lo schema JSON equivalente è in schema/,
// per gli adattatori scritti in altri linguaggi (es. Kotlin per IntelliJ).

/** Aumenta quando cambia la forma dei messaggi in modo incompatibile. */
export const PROTOCOL_VERSION = 1;

export type NodeKind =
  | 'repo'
  | 'package'
  | 'class'
  | 'interface'
  | 'enum'
  | 'record'
  | 'annotation'
  | 'method';

export type EdgeKind = 'uses' | 'extends' | 'implements' | 'calls';

export interface CodeNode {
  id: string;
  kind: NodeKind;
  /** Nome breve mostrato nell'etichetta. */
  name: string;
  /** Nome qualificato (package o classe), per ricerca e tooltip. */
  fqn: string;
  /** Contenitore diretto: repo > package > tipo > (tipo annidato) > metodo. */
  parent?: string;
  /** Nome del repository di appartenenza. */
  repo: string;
  /** File sorgente (URI come stringa) e righe 0-based, se il nodo ha una posizione. */
  uri?: string;
  line?: number;
  endLine?: number;
  /** Peso per la dimensione della forma: righe di codice o numero di figli. */
  weight: number;
}

export interface CodeEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  /** true se sorgente e destinazione stanno in repository diversi. */
  crossRepo: boolean;
}

export interface CodeGraph {
  nodes: CodeNode[];
  edges: CodeEdge[];
  repos: string[];
  /** Da dove viene il grafo: 'scanner' (graph-core) o 'psi' (IntelliJ), utile per il debug. */
  source?: string;
  /** Avvisi non bloccanti, per esempio nomi qualificati duplicati tra repository. */
  warnings: string[];
}

// Messaggi tra estensione e webview.
export type ToWebview =
  | { type: 'graph'; graph: CodeGraph }
  | { type: 'calls'; typeId: string; edges: CodeEdge[] }
  | { type: 'reveal'; id: string }
  | { type: 'status'; text: string };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'open'; id: string }
  | { type: 'loadCalls'; typeId: string }
  | { type: 'refresh' };

/**
 * Convenzione sugli id, identica in ogni adattatore: permette di confrontare
 * i grafi prodotti da IDE diversi e di salvare lo stato della vista.
 * Le righe sono 0-based; per i metodi è la riga del nome.
 */
export const ids = {
  repo: (repo: string) => `r:${repo}`,
  package: (repo: string, pkg: string) => `p:${repo}:${pkg}`,
  type: (repo: string, fqn: string) => `t:${repo}:${fqn}`,
  method: (typeId: string, name: string, line: number) => `m:${typeId}#${name}@${line}`,
};

/** Stato della vista che l'host conserva tra una sessione e l'altra. */
export interface ViewerState {
  expanded: string[];
  selected: string | null;
  kinds: EdgeKind[];
  isolate: boolean;
  /** Componente in cui si è "entrati": la scena mostra solo il suo contenuto. */
  scope?: string | null;
  /** Posizioni salvate dei nodi, per un layout stabile tra una sessione e l'altra. */
  positions?: Record<string, [number, number, number]>;
}
