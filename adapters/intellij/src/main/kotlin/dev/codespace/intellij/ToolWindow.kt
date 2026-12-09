package dev.codespace.intellij

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ui.content.ContentFactory

const val TOOL_WINDOW_ID = "Code Space 3D"

/** Tiene il pannello del progetto, per le azioni. */
@Service(Service.Level.PROJECT)
class CodeSpaceService {
    var panel: CodeSpacePanel? = null
}

class CodeSpaceToolWindowFactory : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = CodeSpacePanel(project)
        Disposer.register(toolWindow.disposable, panel)
        val service = project.service<CodeSpaceService>()
        service.panel = panel
        Disposer.register(panel) { if (service.panel === panel) service.panel = null }
        val content = ContentFactory.getInstance().createContent(panel.component, "", false)
        toolWindow.contentManager.addContent(content)
    }
}

/** Apre la vista 3D e mette a fuoco il simbolo sotto il cursore. */
class RevealInCodeSpaceAction : AnAction(), DumbAware {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val window = ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW_ID) ?: return
        window.activate { project.service<CodeSpaceService>().panel?.revealCurrentEditor() }
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }

    override fun getActionUpdateThread() = ActionUpdateThread.BGT
}

class RefreshCodeSpaceAction : AnAction(), DumbAware {
    override fun actionPerformed(e: AnActionEvent) {
        e.project?.service<CodeSpaceService>()?.panel?.rebuild()
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }

    override fun getActionUpdateThread() = ActionUpdateThread.BGT
}
