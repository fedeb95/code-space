package dev.codespace.intellij

import com.intellij.openapi.application.PathManager
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.ui.JBColor
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.Color
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/**
 * Il viewer (viewer.js, viewer.css, index.html) è incluso nel jar del plugin.
 * Lo estrae nella cartella di sistema dell'IDE e prepara una index.html con i
 * colori del tema corrente, così JCEF lo carica come pagina file:// normale.
 */
object ViewerResources {
    private const val RESOURCE_DIR = "/viewer"

    fun prepare(): Path {
        val dir = Path.of(PathManager.getSystemPath(), "code-space", "viewer")
        Files.createDirectories(dir)
        for (name in listOf("viewer.js", "viewer.css")) {
            val stream = javaClass.getResourceAsStream("$RESOURCE_DIR/$name")
                ?: error("Risorsa mancante: $RESOURCE_DIR/$name (esegui npm run build nella radice del monorepo)")
            stream.use { Files.copy(it, dir.resolve(name), StandardCopyOption.REPLACE_EXISTING) }
        }
        val template = javaClass.getResourceAsStream("$RESOURCE_DIR/index.html")!!.use { String(it.readAllBytes()) }
        val page = dir.resolve("index.html")
        Files.writeString(page, template.replace("<!-- code-space:theme -->", themeStyle()))
        return page
    }

    /** Variabili CSS che il viewer legge (stessi nomi del tema di VS Code). */
    private fun themeStyle(): String {
        val scheme = EditorColorsManager.getInstance().globalScheme
        val vars = mapOf(
            "--vscode-editor-background" to scheme.defaultBackground,
            "--vscode-editor-foreground" to scheme.defaultForeground,
            "--vscode-sideBar-background" to UIUtil.getPanelBackground(),
            "--vscode-panel-border" to JBColor.border(),
            "--vscode-descriptionForeground" to UIUtil.getContextHelpForeground(),
            "--vscode-focusBorder" to JBUI.CurrentTheme.Focus.focusColor(),
            "--vscode-input-background" to UIUtil.getTextFieldBackground(),
        ).entries.joinToString("") { (k, c) -> "$k:${hex(c)};" }
        val fonts = "--vscode-font-family:'${UIUtil.getLabelFont().family}',system-ui,sans-serif;" +
            "--vscode-editor-font-family:'${scheme.editorFontName}',monospace;"
        return "<style>:root{$vars$fonts}</style>"
    }

    private fun hex(c: Color) = String.format("#%02x%02x%02x", c.red, c.green, c.blue)
}
