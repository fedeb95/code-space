package dev.codespace.intellij

import com.google.gson.Gson
import com.google.gson.JsonParser
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.CaretEvent
import com.intellij.openapi.editor.event.CaretListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.ui.components.JBLabel
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefJSQuery
import com.intellij.util.Alarm
import com.intellij.util.concurrency.AppExecutorUtil
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.handler.CefLoadHandlerAdapter
import javax.swing.JComponent
import javax.swing.SwingConstants

/**
 * Host IntelliJ del viewer: browser JCEF + bridge JS, grafo dalla PSI,
 * navigazione verso l'editor e dall'editor verso la vista.
 */
class CodeSpacePanel(private val project: Project) : Disposable {
    private val log = logger<CodeSpacePanel>()
    private val gson = Gson()
    private val browser: JBCefBrowser? = if (JBCefApp.isSupported()) JBCefBrowser() else null
    private val query: JBCefJSQuery? = browser?.let { JBCefJSQuery.create(it as JBCefBrowserBase) }

    @Volatile private var index: GraphIndex? = null
    @Volatile private var lastRevealed: String? = null
    @Volatile private var pendingReveal: Pair<String, Int>? = null

    private val revealAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
    private val rebuildAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)

    val component: JComponent = browser?.component
        ?: JBLabel("Il browser integrato (JCEF) non è disponibile in questo IDE.", SwingConstants.CENTER)

    init {
        if (browser != null && query != null) {
            Disposer.register(this, browser)
            Disposer.register(this, query)
            query.addHandler { json ->
                AppExecutorUtil.getAppExecutorService().execute { onMessage(json) }
                null
            }
            browser.jbCefClient.addLoadHandler(object : CefLoadHandlerAdapter() {
                override fun onLoadEnd(cefBrowser: CefBrowser, frame: CefFrame, httpStatusCode: Int) {
                    if (frame.isMain) injectBridge()
                }
            }, browser.cefBrowser)
            browser.loadURL(ViewerResources.prepare().toUri().toString())
            listenToEditor()
            listenToFiles()
        }
    }

    // ---------- bridge ----------

    private fun injectBridge() {
        val b = browser ?: return
        val q = query ?: return
        val js = "window.codeSpaceBridge={post:function(json){${q.inject("json")}}};" +
            "window.dispatchEvent(new Event('codeSpaceBridgeReady'));"
        b.cefBrowser.executeJavaScript(js, b.cefBrowser.url, 0)
    }

    private fun send(msg: ToViewer) {
        val b = browser ?: return
        b.cefBrowser.executeJavaScript("window.postMessage(${gson.toJson(msg)},'*');", b.cefBrowser.url, 0)
    }

    private fun onMessage(json: String) {
        val obj = runCatching { JsonParser.parseString(json).asJsonObject }.getOrNull() ?: return
        when (obj.get("type")?.asString) {
            "ready" -> index?.let { send(ToViewer.Graph(it.graph)) } ?: rebuild()
            "refresh" -> rebuild()
            "open" -> open(obj.get("id").asString)
            "loadCalls" -> loadCalls(obj.get("typeId").asString)
        }
    }

    // ---------- grafo e chiamate ----------

    fun rebuild() {
        val started = System.currentTimeMillis()
        send(ToViewer.Status("Analisi del progetto con la PSI…"))
        ReadAction.nonBlocking<GraphIndex> { PsiGraphBuilder(project).build() }
            .inSmartMode(project)
            .expireWith(this)
            .submit(AppExecutorUtil.getAppExecutorService())
            .onSuccess { idx ->
                index = idx
                val g = idx.graph
                val types = g.nodes.count { it.kind !in setOf("repo", "package", "method") }
                send(ToViewer.Graph(g))
                send(ToViewer.Status("${g.repos.size} repository · $types tipi · ${g.edges.size} legami · ${System.currentTimeMillis() - started} ms"))
                g.warnings.take(5).forEach { log.warn("[Code Space] $it") }
                pendingReveal?.let { (url, line) -> pendingReveal = null; revealAt(url, line, force = true) }
            }
            .onError { e ->
                log.warn("Code Space: errore nella costruzione del grafo", e)
                send(ToViewer.Status("Errore nella costruzione del grafo: ${e.message}"))
            }
    }

    private fun loadCalls(typeId: String) {
        val idx = index ?: return
        send(ToViewer.Status("Cerco le chiamate…"))
        ReadAction.nonBlocking<List<CodeEdge>> { PsiCalls.forType(project, idx, typeId) }
            .inSmartMode(project)
            .expireWith(this)
            .submit(AppExecutorUtil.getAppExecutorService())
            .onSuccess { edges ->
                send(ToViewer.Calls(typeId, edges))
                send(ToViewer.Status("${edges.size} chiamate trovate"))
            }
            .onError { e -> send(ToViewer.Status("Chiamate non disponibili: ${e.message}")) }
    }

    // ---------- navigazione ----------

    private fun open(id: String) {
        val node = index?.byId?.get(id) ?: return
        val uri = node.uri ?: return
        lastRevealed = id // evita che il cursore rimandi indietro lo stesso nodo
        ApplicationManager.getApplication().invokeLater {
            if (project.isDisposed) return@invokeLater
            val file = VirtualFileManager.getInstance().findFileByUrl(uri) ?: return@invokeLater
            OpenFileDescriptor(project, file, node.line ?: 0, 0).navigate(true)
        }
    }

    private fun revealAt(url: String, line: Int, force: Boolean = false) {
        val idx = index
        if (idx == null) {
            pendingReveal = url to line
            return
        }
        val node = idx.nodeAt(url, line) ?: return
        if (!force && node.id == lastRevealed) return
        lastRevealed = node.id
        send(ToViewer.Reveal(node.id))
    }

    /** Usato dall'azione "Mostra in Code Space 3D". */
    fun revealCurrentEditor() {
        val editor = FileEditorManager.getInstance(project).selectedTextEditor ?: return
        val file = FileDocumentManager.getInstance().getFile(editor.document) ?: return
        revealAt(file.url, editor.caretModel.logicalPosition.line, force = true)
    }

    private fun listenToEditor() {
        EditorFactory.getInstance().eventMulticaster.addCaretListener(object : CaretListener {
            override fun caretPositionChanged(event: CaretEvent) {
                val editor = event.editor
                if (editor.project != project) return
                val file = FileDocumentManager.getInstance().getFile(editor.document) ?: return
                if (file.extension != "java") return
                val line = event.newPosition.line
                revealAlarm.cancelAllRequests()
                revealAlarm.addRequest({ revealAt(file.url, line) }, 250)
            }
        }, this)
    }

    private fun listenToFiles() {
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: MutableList<out VFileEvent>) {
                if (events.none { it.path.endsWith(".java") }) return
                rebuildAlarm.cancelAllRequests()
                rebuildAlarm.addRequest({ rebuild() }, 1500)
            }
        })
    }

    override fun dispose() {}
}
