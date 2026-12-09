# Code Space 3D per IntelliJ

Plugin per IntelliJ IDEA (2025.3 o successivo) che mostra la vista 3D di Code Space in un pannello laterale. La vista è lo stesso `packages/viewer` dell'estensione VS Code, caricato nel browser integrato (JCEF); il grafo viene dalla PSI di IntelliJ.

## Compilare e provare

Servono JDK 21 e, nella radice del monorepo, un `npm run build` già eseguito: copia il viewer in `src/main/resources/viewer`.

```bash
./gradlew runIde        # avvia un IntelliJ di prova con il plugin
./gradlew buildPlugin   # crea build/distributions/code-space-intellij-0.2.0.zip
```

Lo zip si installa da **Settings → Plugins → ⚙ → Install Plugin from Disk…**.

## Uso

- Pannello **Code Space 3D** sul lato destro.
- **Mostra in Code Space 3D** nel menu contestuale dell'editor e in **Tools**: apre il pannello sul simbolo sotto il cursore.
- **Ricostruisci il grafo di Code Space** in **Tools**.
- Muovendo il cursore nell'editor la vista segue; doppio clic su un metodo nella vista apre il codice.
- I comandi della vista (ricerca con `/`, `I` per "Solo vicini", Backspace per salire di livello) sono gli stessi di VS Code.

## Differenze rispetto a VS Code

- **Repository**: ogni radice VCS del progetto è un repository; senza VCS, ogni content root.
- **Legami più precisi**: i riferimenti sono risolti dalla PSI, quindi compaiono anche i tipi usati tramite `var` o con il nome qualificato. Il legame "usa" parte dalla classe che contiene il riferimento (anche annidata), non dalla prima classe del file.
- **Chiamate**: quelle in uscita dalla risoluzione dei metodi chiamati, quelle in entrata da `MethodReferencesSearch` sullo scope del progetto.
- Il grafo si costruisce in smart mode: finché l'IDE indicizza, la vista aspetta.

## File

```
Protocol.kt         specchio del protocollo (classi dati, id, messaggi)
PsiGraphBuilder.kt  grafo dalla PSI, stessi id di graph-core
PsiCalls.kt         chiamate in entrata e in uscita per i metodi di un tipo
GraphIndex.kt       ricerche per posizione e per nome qualificato
CodeSpacePanel.kt   JCEF, bridge JS, messaggi, sincronizzazione con l'editor, ricostruzione
ViewerResources.kt  estrae il viewer dal jar e applica i colori del tema
ToolWindow.kt       pannello, servizio di progetto, azioni
```

## Stato

Il codice non è ancora stato compilato: va verificato con `./gradlew runIde`. Le versioni in `build.gradle.kts` (IntelliJ Platform Gradle Plugin 2.20.1, Kotlin 2.2.20, piattaforma 2025.3, Gradle 9.1) sono quelle indicate dalla documentazione JetBrains al momento della scrittura.
