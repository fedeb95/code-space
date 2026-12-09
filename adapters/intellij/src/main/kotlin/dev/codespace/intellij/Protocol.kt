package dev.codespace.intellij

// Specchio in Kotlin di packages/protocol (vedi schema/protocol.schema.json).
// Gli id devono restare identici a quelli prodotti da graph-core.

data class CodeNode(
    val id: String,
    val kind: String,
    val name: String,
    val fqn: String,
    val parent: String?,
    val repo: String,
    val uri: String?,
    val line: Int?,
    val endLine: Int?,
    var weight: Int,
)

data class CodeEdge(
    val source: String,
    val target: String,
    val kind: String,
    val crossRepo: Boolean,
)

data class CodeGraph(
    val nodes: List<CodeNode>,
    val edges: List<CodeEdge>,
    val repos: List<String>,
    val warnings: List<String>,
    val source: String = "psi",
)

object Ids {
    fun repo(repo: String) = "r:$repo"
    fun pkg(repo: String, pkg: String) = "p:$repo:$pkg"
    fun type(repo: String, fqn: String) = "t:$repo:$fqn"
    fun method(typeId: String, name: String, line: Int) = "m:$typeId#$name@$line"
}

/** Messaggi verso il viewer. */
sealed class ToViewer(val type: String) {
    class Graph(val graph: CodeGraph) : ToViewer("graph")
    class Calls(val typeId: String, val edges: List<CodeEdge>) : ToViewer("calls")
    class Reveal(val id: String) : ToViewer("reveal")
    class Status(val text: String) : ToViewer("status")
}
