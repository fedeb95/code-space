# Code Space 3D for IntelliJ

An IntelliJ IDEA plugin (2025.3 or later) that shows the Code Space 3D view in a side panel. The view is the same `packages/viewer` used by the VS Code extension, loaded in the embedded browser (JCEF); the graph comes from IntelliJ's PSI.

## Build and try

You need JDK 21 and, at the monorepo root, a completed `npm run build`: it copies the viewer into `src/main/resources/viewer`.

```bash
./gradlew runIde        # starts a sandbox IntelliJ with the plugin
./gradlew buildPlugin   # creates build/distributions/code-space-intellij-<version>.zip
```

Install the zip from **Settings → Plugins → ⚙ → Install Plugin from Disk…**. CI builds it on every push, see the root README.

## Usage

- **Code Space 3D** panel on the right side.
- **Mostra in Code Space 3D** ("Show in Code Space 3D") in the editor context menu and under **Tools**: opens the panel on the symbol under the cursor.
- **Ricostruisci il grafo di Code Space** ("Rebuild the Code Space graph") under **Tools**.
- The view follows the cursor as you move it in the editor; double-clicking a method in the view opens its code.
- View controls (search with `/`, `I` for neighbors only, Backspace to go up a level) are the same as in VS Code.

## Differences from VS Code

- **Repositories**: each VCS root of the project is a repository; without VCS, each content root.
- **More precise links**: references are resolved by the PSI, so types used through `var` or by fully qualified name show up too. A "uses" link starts from the class that contains the reference (nested classes included), not from the first class in the file.
- **Calls**: outgoing calls come from resolving the called methods, incoming ones from `MethodReferencesSearch` over the project scope.
- The graph is built in smart mode: while the IDE is indexing, the view waits.

## Files

```
Protocol.kt         Kotlin mirror of the protocol (data classes, ids, messages)
PsiGraphBuilder.kt  graph from the PSI, same ids as graph-core
PsiCalls.kt         incoming and outgoing calls for the methods of a type
GraphIndex.kt       lookups by position and by qualified name
CodeSpacePanel.kt   JCEF, JS bridge, messages, editor sync, rebuilds
ViewerResources.kt  extracts the viewer from the jar and applies the theme colors
ToolWindow.kt       panel, project service, actions
```

## Status

The plugin compiles and packages in CI, but has not yet been run inside the IDE: try it with `./gradlew runIde` or by installing the zip produced by CI. The plugin's UI is in Italian.
