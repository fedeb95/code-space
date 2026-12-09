# Code Space 3D

Code as a navigable 3D space: packages, classes and methods are abstract shapes, the links between components are edges aggregated at the level you are looking at, and several repositories live side by side in the same view. One shared core, one adapter per IDE.

## Layout

```
packages/
  protocol/     graph model, id convention, host ↔ viewer messages (+ JSON schema)
  graph-core/   Java scanner and multi-repository graph builder, no IDE needed; includes a CLI
  viewer/       3D view in HTML/JS: engine, skins, abstract host; the build produces dist/index.html
adapters/
  vscode/       VS Code extension (TypeScript): graph from graph-core, calls from the language server
  intellij/     IntelliJ plugin (Kotlin): graph and calls from the PSI, viewer inside JCEF
```

What is shared and what is not:

| | VS Code | IntelliJ |
|---|---|---|
| 3D view | `packages/viewer` | the same `packages/viewer`, loaded in JCEF |
| Graph | `graph-core` (scanner) | the IDE's PSI, same ids and same rules |
| Calls | language server call hierarchy | `MethodReferencesSearch` and PSI resolution |
| Messages | `acquireVsCodeApi` | `window.codeSpaceBridge` (JBCefJSQuery) |

## Download the plugins

Every push to `main` and every pull request builds both plugins with GitHub Actions. Download them from the run page (**Actions → Build plugins → run → Artifacts**; you need to be signed in to GitHub):

- `code-space-vscode`: the `.vsix` file, installed with **Install from VSIX…**
- `code-space-intellij`: the `.zip` file, installed with **Settings → Plugins → ⚙ → Install Plugin from Disk…**

For a public, permanent release, either push a tag (`git tag v0.3.0 && git push origin v0.3.0`) or create a release on github.com (**Releases → Draft a new release**, with a new tag such as `v0.3.0`). The pipeline builds both plugins and attaches them to the release, where anyone can download them. Before releasing, set the same version in `adapters/vscode/package.json` and `adapters/intellij/build.gradle.kts`.

## Commands

```bash
npm install
npm run build             # viewer, VS Code extension, CLI; copies the viewer into the adapters
npm test                  # scanner and graph tests on two sample repositories
npm run typecheck
npm run package:vscode    # dist/code-space-vscode-<version>.vsix
npm run graph -- <repo1> <repo2> --out graph.json   # build a graph from the command line
```

The IntelliJ plugin is built with Gradle from its own folder, after `npm run build`:

```bash
cd adapters/intellij
./gradlew runIde          # starts a sandbox IntelliJ with the plugin
./gradlew buildPlugin     # build/distributions/code-space-intellij-<version>.zip
```

## Adding an IDE

An adapter has four jobs, all described in `packages/protocol/schema/protocol.schema.json` and `packages/viewer/src/host.ts`:

1. **Show the viewer**: load `packages/viewer/dist/index.html` in a webview. Optionally replace the `<!-- code-space:theme -->` comment with CSS variables for the IDE theme.
2. **Receive messages**: define `window.codeSpaceBridge = { post(json) {…} }` and dispatch the `codeSpaceBridgeReady` event. Messages already queued (`ready` first) are delivered at that moment.
3. **Send the graph**: `window.postMessage({type: 'graph', graph}, '*')`, using the id convention (`r:`, `p:`, `t:`, `m:`). Instead of its own analyzer, it can use the `graph-core` CLI.
4. **Navigate**: open the file on `open`, answer `loadCalls` with `calls`, send `reveal` when the cursor moves.

## Status

- VS Code: covered by tests, a simulated VS Code and the view running in a browser; not yet tried on a real project.
- IntelliJ: compiles and packages in CI, but has not yet been run inside the IDE (`./gradlew runIde`).
- The same viewer is tested in a browser with both the VS Code host and the generic bridge used by IntelliJ.
- The plugins' user interface is in Italian.

## License

[MIT](LICENSE) © 2026 fedeb95
