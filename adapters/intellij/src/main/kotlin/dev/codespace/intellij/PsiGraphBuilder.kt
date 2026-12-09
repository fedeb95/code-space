package dev.codespace.intellij

import com.intellij.ide.highlighter.JavaFileType
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.vcs.ProjectLevelVcsManager
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.JavaRecursiveElementWalkingVisitor
import com.intellij.psi.PsiClass
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiImportStatementBase
import com.intellij.psi.PsiJavaCodeReferenceElement
import com.intellij.psi.PsiJavaFile
import com.intellij.psi.PsiManager
import com.intellij.psi.PsiMethod
import com.intellij.psi.PsiPackageStatement
import com.intellij.psi.PsiReferenceExpression
import com.intellij.psi.SmartPointerManager
import com.intellij.psi.SmartPsiElementPointer
import com.intellij.psi.search.FileTypeIndex
import com.intellij.psi.search.GlobalSearchScope
import com.intellij.psi.util.PsiTreeUtil

/**
 * Costruisce il grafo con la PSI di IntelliJ. Produce gli stessi id e le stesse
 * regole di graph-core, ma con riferimenti risolti dal compilatore dell'IDE:
 * niente euristiche sui nomi, e i tipi usati tramite `var` o nomi qualificati ci sono.
 *
 * Va chiamato dentro una read action, in smart mode (indici pronti).
 */
class PsiGraphBuilder(private val project: Project) {

    private data class Repo(val name: String, val root: VirtualFile)

    private val nodes = LinkedHashMap<String, CodeNode>()
    private val edges = LinkedHashMap<String, CodeEdge>()
    private val warnings = mutableListOf<String>()
    private val pointers = HashMap<String, SmartPsiElementPointer<PsiClass>>()
    /** fqn -> id dei tipi (più di uno se lo stesso fqn è in più repository) */
    private val byFqn = HashMap<String, MutableList<String>>()

    fun build(): GraphIndex {
        val repos = discoverRepos()
        val files = FileTypeIndex.getFiles(JavaFileType.INSTANCE, GlobalSearchScope.projectScope(project))
        val psiManager = PsiManager.getInstance(project)
        val javaFiles = mutableListOf<Pair<PsiJavaFile, Repo>>()

        // 1. Nodi
        for (vf in files) {
            ProgressManager.checkCanceled()
            val repo = repos.filter { VfsUtilCore.isAncestor(it.root, vf, false) }
                .maxByOrNull { it.root.path.length } ?: continue
            val psi = psiManager.findFile(vf) as? PsiJavaFile ?: continue
            javaFiles += psi to repo
            addRepo(repo)
            val pkgId = Ids.pkg(repo.name, psi.packageName)
            nodes.getOrPut(pkgId) {
                CodeNode(pkgId, "package", psi.packageName.ifEmpty { "(default)" }, psi.packageName,
                    Ids.repo(repo.name), repo.name, null, null, null, 0)
            }
            for (cls in psi.classes) addClass(cls, pkgId, repo, psi)
        }

        // 2. Legami
        for ((file, repo) in javaFiles) {
            ProgressManager.checkCanceled()
            for (cls in allClasses(file.classes.asList())) {
                val from = typeIdOf(cls, repo.name) ?: continue
                cls.extendsListTypes.forEach { addEdge(from, it.resolve(), "extends", repo.name) }
                cls.implementsListTypes.forEach { addEdge(from, it.resolve(), "implements", repo.name) }
            }
            fun handle(reference: PsiJavaCodeReferenceElement) {
                if (PsiTreeUtil.getParentOfType(reference, PsiImportStatementBase::class.java, PsiPackageStatement::class.java) != null) return
                val target = reference.resolve() as? PsiClass ?: return
                val owner = owningClass(reference) ?: return
                val from = typeIdOf(owner, repo.name) ?: return
                addEdge(from, target, "uses", repo.name)
            }
            file.accept(object : JavaRecursiveElementWalkingVisitor() {
                override fun visitReferenceElement(reference: PsiJavaCodeReferenceElement) {
                    super.visitReferenceElement(reference)
                    handle(reference)
                }

                // es. il qualificatore `Order` in `Order.create()`; i doppioni si fondono in addEdge
                override fun visitReferenceExpression(expression: PsiReferenceExpression) {
                    super.visitReferenceExpression(expression)
                    handle(expression)
                }
            })
        }

        // 3. Pesi aggregati
        for (n in nodes.values.toList()) {
            if (n.kind in setOf("repo", "package", "method")) continue
            val parent = n.parent?.let { nodes[it] } ?: continue
            if (parent.kind == "package") {
                parent.weight += n.weight
                nodes[Ids.repo(n.repo)]?.let { it.weight += n.weight }
            }
        }

        val graph = CodeGraph(
            nodes = nodes.values.toList(),
            edges = edges.values.toList(),
            repos = repos.map { it.name }.filter { nodes.containsKey(Ids.repo(it)) },
            warnings = warnings,
        )
        return GraphIndex(graph, pointers)
    }

    /** Radici VCS (una per repository git); senza VCS, le content root del progetto. */
    private fun discoverRepos(): List<Repo> {
        val roots = ProjectLevelVcsManager.getInstance(project).getAllVcsRoots().map { it.path }.ifEmpty {
            ProjectRootManager.getInstance(project).contentRoots.toList()
        }
        val used = HashSet<String>()
        return roots.distinctBy { it.path }.map { root ->
            var name = root.name
            var k = 2
            while (!used.add(name)) name = "${root.name}-${k++}"
            Repo(name, root)
        }
    }

    private fun addRepo(repo: Repo) {
        val id = Ids.repo(repo.name)
        nodes.getOrPut(id) { CodeNode(id, "repo", repo.name, repo.name, null, repo.name, null, null, null, 0) }
    }

    private fun addClass(cls: PsiClass, parentId: String, repo: Repo, file: PsiJavaFile) {
        val fqn = cls.qualifiedName ?: return
        val id = Ids.type(repo.name, fqn)
        val doc = PsiDocumentManager.getInstance(project).getDocument(file) ?: return
        val start = doc.getLineNumber((cls.nameIdentifier ?: cls).textRange.startOffset)
        val end = doc.getLineNumber(cls.textRange.endOffset)
        val kind = when {
            cls.isAnnotationType -> "annotation"
            cls.isInterface -> "interface"
            cls.isEnum -> "enum"
            cls.isRecord -> "record"
            else -> "class"
        }
        nodes[id] = CodeNode(id, kind, cls.name ?: fqn.substringAfterLast('.'), fqn, parentId, repo.name,
            file.virtualFile.url, start, end, maxOf(1, end - start + 1))
        val existing = byFqn.getOrPut(fqn) { mutableListOf() }
        if (existing.any { !it.startsWith("t:${repo.name}:") }) warnings += "$fqn è definito in più repository"
        existing += id
        pointers[id] = SmartPointerManager.createPointer(cls)

        for (m in cls.methods) {
            val nameId = m.nameIdentifier ?: continue // metodi impliciti (es. accessor dei record)
            val line = doc.getLineNumber(nameId.textRange.startOffset)
            val endLine = doc.getLineNumber(m.textRange.endOffset)
            val mid = Ids.method(id, m.name, line)
            nodes[mid] = CodeNode(mid, "method", "${m.name}()", "$fqn.${m.name}", id, repo.name,
                file.virtualFile.url, line, endLine, maxOf(1, endLine - line + 1))
        }
        for (inner in cls.innerClasses) addClass(inner, id, repo, file)
    }

    private fun allClasses(top: List<PsiClass>): List<PsiClass> = top.flatMap { listOf(it) + allClasses(it.innerClasses.asList()) }

    /** La classe con nome (non anonima né locale) che contiene il riferimento. */
    private fun owningClass(e: PsiElement): PsiClass? {
        var c = PsiTreeUtil.getParentOfType(e, PsiClass::class.java)
        while (c != null && c.qualifiedName == null) c = PsiTreeUtil.getParentOfType(c, PsiClass::class.java)
        return c
    }

    private fun typeIdOf(cls: PsiClass, preferRepo: String): String? {
        val list = byFqn[cls.qualifiedName ?: return null] ?: return null
        return list.firstOrNull { it.startsWith("t:$preferRepo:") } ?: list.first()
    }

    private fun addEdge(from: String, target: PsiClass?, kind: String, repo: String) {
        val to = target?.let { typeIdOf(it, repo) } ?: return
        if (from == to) return
        val a = nodes[from] ?: return
        val b = nodes[to] ?: return
        // Come graph-core: nessun legame tra un tipo e i suoi tipi annidati.
        if (a.fqn.startsWith(b.fqn + ".") || b.fqn.startsWith(a.fqn + ".")) return
        if (kind == "uses" && (edges.containsKey("$from|$to|extends") || edges.containsKey("$from|$to|implements"))) return
        if (kind != "uses") edges.remove("$from|$to|uses")
        edges["$from|$to|$kind"] = CodeEdge(from, to, kind, a.repo != b.repo)
    }

    companion object {
        /** Id del nodo per un metodo PSI qualunque, anche compilato (codice di un altro repo visto come jar). */
        fun methodNodeId(index: GraphIndex, method: PsiMethod, preferRepo: String?): String? {
            val cls = method.containingClass ?: return null
            val type = index.typeByFqn(cls.qualifiedName ?: return null, preferRepo) ?: return null
            val candidates = index.methodsOf(type.id).filter { it.name == "${method.name}()" }
            if (candidates.isEmpty()) return type.id
            val file = method.containingFile
            val doc = file?.let { PsiDocumentManager.getInstance(method.project).getDocument(it) }
            val line = method.nameIdentifier?.textRange?.startOffset?.let { doc?.getLineNumber(it) }
            return candidates.firstOrNull { it.line == line }?.id ?: candidates.first().id
        }
    }
}
