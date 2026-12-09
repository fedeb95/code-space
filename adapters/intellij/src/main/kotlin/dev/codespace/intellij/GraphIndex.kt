package dev.codespace.intellij

import com.intellij.psi.PsiClass
import com.intellij.psi.SmartPsiElementPointer

/** Grafo più gli indici che servono all'host: posizione → nodo, id → classe PSI. */
class GraphIndex(
    val graph: CodeGraph,
    private val classPointers: Map<String, SmartPsiElementPointer<PsiClass>>,
) {
    val byId: Map<String, CodeNode> = graph.nodes.associateBy { it.id }
    private val byUri: Map<String, List<CodeNode>> = graph.nodes.filter { it.uri != null }.groupBy { it.uri!! }
    private val typesByFqn: Map<String, List<CodeNode>> =
        graph.nodes.filter { it.kind !in setOf("repo", "package", "method") }.groupBy { it.fqn }
    private val methodsByType: Map<String, List<CodeNode>> =
        graph.nodes.filter { it.kind == "method" && it.parent != null }.groupBy { it.parent!! }

    /** Il nodo più interno (metodo, poi tipo) che contiene la riga. */
    fun nodeAt(uri: String, line: Int): CodeNode? =
        byUri[uri].orEmpty()
            .filter { it.line != null && it.endLine != null && line in it.line..it.endLine }
            .minByOrNull { it.endLine!! - it.line!! }

    fun psiClass(typeId: String): PsiClass? = classPointers[typeId]?.element

    fun methodsOf(typeId: String): List<CodeNode> = methodsByType[typeId].orEmpty()

    /** Tipo per nome qualificato, preferendo il repository indicato. */
    fun typeByFqn(fqn: String, preferRepo: String? = null): CodeNode? {
        val list = typesByFqn[fqn] ?: return null
        return list.firstOrNull { it.repo == preferRepo } ?: list.first()
    }
}
