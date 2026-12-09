# Code Space 3D

Il codice come spazio 3D navigabile: package, classi e metodi sono forme astratte, i legami tra componenti sono archi aggregati al livello che stai guardando, e più repository convivono nella stessa vista. Un core comune e un adattatore per ogni IDE.

## Struttura

```
packages/
  protocol/     modello del grafo, convenzione sugli id, messaggi host ↔ viewer (+ schema JSON)
  graph-core/   scanner Java e costruzione del grafo multi-repo, senza IDE; include una CLI
  viewer/       vista 3D in HTML/JS: motore, skin, host astratto; il build produce dist/index.html
adapters/
  vscode/       estensione VS Code (TypeScript): grafo da graph-core, chiamate dal language server
  intellij/     plugin IntelliJ (Kotlin): grafo e chiamate dalla PSI, viewer dentro JCEF
```

Cosa è condiviso e cosa no:

| | VS Code | IntelliJ |
|---|---|---|
| Vista 3D | `packages/viewer` | stesso `packages/viewer`, caricato in JCEF |
| Grafo | `graph-core` (scanner) | PSI dell'IDE, stessi id e stesse regole |
| Chiamate | call hierarchy del language server | `MethodReferencesSearch` e risoluzione PSI |
| Messaggi | `acquireVsCodeApi` | `window.codeSpaceBridge` (JBCefJSQuery) |

## Scaricare i plugin

Ogni push su `main` e ogni pull request costruiscono i due plugin con GitHub Actions. Si scaricano dalla pagina della run (**Actions → Build dei plugin → run → Artifacts**, serve essere collegati a GitHub):

- `code-space-vscode`: il file `.vsix`, da installare con **Install from VSIX…**
- `code-space-intellij`: lo `.zip`, da installare con **Settings → Plugins → ⚙ → Install Plugin from Disk…**

Per una versione pubblica e permanente si crea un tag, per esempio `git tag v0.2.0 && git push origin v0.2.0`: la pipeline pubblica una Release con i due file allegati, scaricabili da chiunque.

## Comandi

```bash
npm install
npm run build             # viewer, estensione VS Code, CLI; copia il viewer negli adattatori
npm test                  # test di scanner e grafo su due repository di prova
npm run typecheck
npm run package:vscode    # dist/code-space-vscode-<versione>.vsix
npm run graph -- <repo1> <repo2> --out grafo.json   # grafo da riga di comando
```

Il plugin IntelliJ si compila con Gradle dalla sua cartella, dopo `npm run build`:

```bash
cd adapters/intellij
./gradlew runIde          # avvia un IntelliJ di prova con il plugin
./gradlew buildPlugin     # build/distributions/code-space-intellij-<versione>.zip
```

## Aggiungere un IDE

Un adattatore deve fare quattro cose, tutte descritte in `packages/protocol/schema/protocol.schema.json` e in `packages/viewer/src/host.ts`:

1. **Mostrare il viewer**: caricare `packages/viewer/dist/index.html` in una webview. Se vuole, sostituisce il commento `<!-- code-space:theme -->` con le variabili CSS del suo tema.
2. **Ricevere i messaggi**: definire `window.codeSpaceBridge = { post(json) {…} }` e lanciare l'evento `codeSpaceBridgeReady`. I messaggi già in coda (per primo `ready`) partono in quel momento.
3. **Inviare il grafo**: `window.postMessage({type: 'graph', graph}, '*')`, con gli id della convenzione (`r:`, `p:`, `t:`, `m:`). In alternativa al proprio analizzatore può usare la CLI di `graph-core`.
4. **Navigare**: aprire il file su `open`, rispondere a `loadCalls` con `calls`, inviare `reveal` quando il cursore si sposta.

## Stato

- VS Code: provato con i test, in un VS Code simulato e con la vista in un browser; non ancora su un progetto reale.
- IntelliJ: codice scritto ma **mai compilato**. Va compilato e provato con `./gradlew runIde`.
- Lo stesso viewer è provato in un browser sia con l'host VS Code sia con il bridge generico usato da IntelliJ.

## Licenza

[MIT](LICENSE) © 2026 fedeb95
