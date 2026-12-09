// Il viewer non sa in quale IDE gira: parla con un "host".
//
// Contratto per chi integra il viewer in un nuovo IDE:
// - verso il viewer: window.postMessage(<ToWebview>, '*')
// - dal viewer: il viewer chiama window.codeSpaceBridge.post(<stringa JSON di FromWebview>).
//   Se il bridge arriva dopo il caricamento della pagina, l'host lo definisce e poi
//   lancia window.dispatchEvent(new Event('codeSpaceBridgeReady')): i messaggi in coda partono.
// - tema: l'host può impostare su :root le variabili CSS --vscode-editor-background,
//   --vscode-editor-foreground e le altre usate in viewer.css, prima che viewer.js venga eseguito.

import type { FromWebview, ViewerState } from '@code-space/protocol';

export interface Host {
  name: string;
  post(msg: FromWebview): void;
  getState(): ViewerState | undefined;
  setState(state: ViewerState): void;
}

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(s: unknown): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
    codeSpaceBridge?: { post(json: string): void };
    /** Messaggi inviati dal viewer quando non c'è un bridge (sviluppo e test). */
    __codeSpaceOut?: FromWebview[];
  }
}

const STORAGE_KEY = 'code-space-viewer-state';

function vscodeHost(api: VsCodeApi): Host {
  return {
    name: 'vscode',
    post: (msg) => api.postMessage(msg),
    getState: () => api.getState() as ViewerState | undefined,
    setState: (s) => api.setState(s),
  };
}

/** Host generico (IntelliJ, altri IDE, browser): bridge JS iniettato + localStorage. */
function bridgeHost(): Host {
  const queue: string[] = [];
  window.__codeSpaceOut = [];
  const flush = () => {
    const bridge = window.codeSpaceBridge;
    if (!bridge) return;
    while (queue.length) bridge.post(queue.shift()!);
  };
  window.addEventListener('codeSpaceBridgeReady', flush);
  return {
    name: 'bridge',
    post(msg) {
      window.__codeSpaceOut!.push(msg);
      queue.push(JSON.stringify(msg));
      flush();
    },
    getState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? (JSON.parse(raw) as ViewerState) : undefined;
      } catch {
        return undefined;
      }
    },
    setState(s) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
      } catch {
        // file:// o sandbox senza storage: lo stato resta solo in memoria
      }
    },
  };
}

export function createHost(): Host {
  if (typeof window.acquireVsCodeApi === 'function') return vscodeHost(window.acquireVsCodeApi());
  return bridgeHost();
}
