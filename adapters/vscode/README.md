# Code Space 3D

A VS Code extension that shows Java code as a navigable 3D space: every component is an abstract shape, the links between components are colored edges, and several repositories share the same view.

![A class opened with its methods and its links to another repository](media/screenshot.png)

## What you see

| Element | Meaning |
|---|---|
| Labeled wireframe shell | open repository or package |
| Dodecahedron | closed package |
| Cube / octahedron / tetrahedron / cylinder / torus | class / interface / enum / record / annotation |
| Small sphere | method (visible when its class is open) |
| White edges | the node can be opened |
| Node color | the repository it belongs to |
| Gray / orange / purple / teal edge | uses / extends / implements / calls |
| Edge thickness | how many references it carries |
| Moving particles | link between different repositories (or a link of the selection) |

Links are **aggregated at the level you are looking at**: when a package is closed, all references from its classes become a single, thicker edge. Open the package and the edge splits into the classes it is made of.

## Navigation

| Action | Effect |
|---|---|
| Click | select: everything else fades, the right panel lists outgoing and incoming links |
| Double-click | **enter** a repository, package or class: it becomes the whole scene; on a method, open the code |
| `E` or **Entra** | enter the selection |
| `Space` or **Apri qui** | open or close the selection in place, without entering it |
| Right-click, `Backspace` or **Livello su** | go up one level |
| `Alt+←` / `Alt+→` or the arrows at the top left | back and forward through what you visited |
| `/` | search by name, qualified name or method; Enter flies to the result |
| `I` or **Solo vicini** | hide everything except the selection and its neighbors |
| `Enter` | open the selection's code |
| `F` | fly to the selection |
| `Esc` | clear selection and isolation |
| Drag a node | it stays where you drop it |
| **Layout iniziale** | forget saved positions and recompute the layout |
| Breadcrumb at the top | every level is clickable to go back to it; ⌂ shows all repositories |

**Packages form a tree**, like the "compact middle packages" view of IDEs: `com.acme.core` contains `model` and `service`, and intermediate levels with a single child are merged into one node.

**Entering a component** shows only what it contains. Whatever lies outside and is linked to it appears as small wireframe nodes marked ↗ (a sibling package, another repository): double-click one to go there.

**The layout is stable**: once settled, every node keeps its position, also across sessions, so the same class is always in the same place. Opening something only moves the new nodes.

When you move the cursor in the editor, the view opens the containers it needs and flies to the method or class you are in (turn it off with `codeSpace.followEditor`).

## Multiple repositories

These count as repositories:

- each folder of a multi-root workspace;
- subfolders (up to 2 levels deep) containing a `.git` folder, if `codeSpace.detectNestedRepositories` is on;
- the paths listed in `codeSpace.extraRepositories`, even outside the workspace.

Types are identified by their **qualified name** (e.g. `com.acme.core.model.Order`), not by their file. That is why an `import` from another repository becomes a link even when that repository reaches the project as a compiled jar. If the same qualified name exists in several repositories, the one in the repository using it wins, and a warning is logged to the console.

## Requirements

VS Code 1.90 or later. Calls between methods need **Language Support for Java by Red Hat**; everything else works without it.

## Development

This extension is part of the Code Space monorepo: layout, protocol and build are described in the root README. In short, from the root:

```bash
npm install
npm run build             # viewer + extension
npm run package:vscode    # creates dist/code-space-vscode-<version>.vsix
```

To try it, open `adapters/vscode` in VS Code and press F5.

## Known limitations

- The scanner resolves references by simple name through imports, the package and wildcard imports. It does not see references written with a fully qualified name in the code body, nor types used only through `var`.
- Calls are loaded for at most 60 methods per class.
- Java only, for now. Other languages need a dedicated scanner or an adapter based on the language server's symbols.
- The extension's UI (commands, panels, settings) is in Italian.
