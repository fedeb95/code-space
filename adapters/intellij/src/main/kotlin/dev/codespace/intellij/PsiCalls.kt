package dev.codespace.intellij

import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiCallExpression
import com.intellij.psi.PsiClass
import com.intellij.psi.PsiMethod
import com.intellij.psi.search.GlobalSearchScope
import com.intellij.psi.search.searches.MethodReferencesSearch
import com.intellij.psi.util.PsiTreeUtil

/**
 * Chiamate in uscita e in entrata per i metodi di un tipo.
 * Equivale alla call hierarchy che VS Code chiede al language server.
 * Va chiamato dentro una read action, in smart mode.
 */
object PsiCalls {
    fun forType(project: Project, index: GraphIndex, typeId: String, limit: Int = 60): List<CodeEdge> {
        val cls = index.psiClass(typeId) ?: return emptyList()
        val repo = index.byId[typeId]?.repo
        val scope = GlobalSearchScope.projectScope(project)
        val edges = LinkedHashMap<String, CodeEdge>()

        fun add(from: String?, to: String?) {
            if (from == null || to == null || from == to) return
            val a = index.byId[from] ?: return
            val b = index.byId[to] ?: return
            edges["$from|$to"] = CodeEdge(from, to, "calls", a.repo != b.repo)
        }

        for (method in cls.methods.filter { it.nameIdentifier != null }.take(limit)) {
            ProgressManager.checkCanceled()
            val self = PsiGraphBuilder.methodNodeId(index, method, repo)

            // in uscita: ogni chiamata nel corpo del metodo
            for (call in PsiTreeUtil.findChildrenOfType(method, PsiCallExpression::class.java)) {
                val target = call.resolveMethod() ?: continue
                add(self, PsiGraphBuilder.methodNodeId(index, target, repo))
            }

            // in entrata: chi, nel progetto, chiama questo metodo
            for (ref in MethodReferencesSearch.search(method, scope, true).findAll()) {
                val caller = PsiTreeUtil.getParentOfType(ref.element, PsiMethod::class.java)
                val from = if (caller != null) {
                    PsiGraphBuilder.methodNodeId(index, caller, null)
                } else {
                    // chiamata in un inizializzatore di campo: la attribuisco alla classe
                    PsiTreeUtil.getParentOfType(ref.element, PsiClass::class.java)?.qualifiedName
                        ?.let { index.typeByFqn(it)?.id }
                }
                add(from, self)
            }
        }
        return edges.values.toList()
    }
}
