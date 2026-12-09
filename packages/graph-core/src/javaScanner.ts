// Scanner Java leggero: ricava package, import, tipi (anche annidati), metodi
// e nomi usati senza aspettare il language server. È volutamente tollerante:
// serve a disegnare la struttura e i legami, non a compilare.

export interface JavaImport {
  name: string; // es. com.acme.core.Order oppure com.acme.core (se wildcard)
  isStatic: boolean;
  wildcard: boolean;
}

export interface JavaMethod {
  name: string;
  line: number;
  endLine: number;
  isConstructor: boolean;
}

export type JavaTypeKind = 'class' | 'interface' | 'enum' | 'record' | 'annotation';

export interface JavaType {
  name: string;
  /** Percorso dentro il file: Outer oppure Outer.Inner */
  path: string;
  kind: JavaTypeKind;
  line: number;
  endLine: number;
  extends: string[];
  implements: string[];
  /** Indice del tipo che lo contiene, se annidato. */
  parentIndex?: number;
  methods: JavaMethod[];
}

export interface JavaFile {
  pkg: string;
  imports: JavaImport[];
  types: JavaType[];
  /** Identificatori con iniziale maiuscola usati nel file (fuori da package/import). */
  usedNames: Set<string>;
}

const KEYWORDS = new Set([
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
  'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float',
  'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native',
  'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp',
  'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void',
  'volatile', 'while', 'var', 'yield', 'record', 'sealed', 'permits', 'non', 'true', 'false', 'null',
]);

interface Token {
  text: string;
  line: number;
  ident: boolean;
}

/** Sostituisce commenti e letterali con spazi, mantenendo gli a capo. */
export function stripJava(src: string): string {
  const out: string[] = [];
  let i = 0;
  const n = src.length;
  const blank = (ch: string) => (ch === '\n' ? '\n' : ' ');
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') { out.push(' '); i++; }
    } else if (c === '/' && c2 === '*') {
      out.push('  '); i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out.push(blank(src[i])); i++; }
      if (i < n) { out.push('  '); i += 2; }
    } else if (c === '"' && c2 === '"' && src[i + 2] === '"') {
      out.push('   '); i += 3;
      while (i < n && !(src[i] === '"' && src[i + 1] === '"' && src[i + 2] === '"' && src[i - 1] !== '\\')) {
        out.push(blank(src[i])); i++;
      }
      if (i < n) { out.push('   '); i += 3; }
    } else if (c === '"' || c === "'") {
      const q = c;
      out.push(' '); i++;
      while (i < n && src[i] !== q && src[i] !== '\n') {
        if (src[i] === '\\') { out.push(' '); i++; }
        if (i < n) { out.push(blank(src[i])); i++; }
      }
      if (i < n && src[i] === q) { out.push(' '); i++; }
    } else {
      out.push(c); i++;
    }
  }
  return out.join('');
}

function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let line = 0;
  const re = /([A-Za-z_$][A-Za-z0-9_$]*)|(\d[\w.]*)|(\n)|([{}()\[\];,.<>=@?:&|!+\-*/%^~])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m[3]) { line++; continue; }
    if (m[1]) tokens.push({ text: m[1], line, ident: true });
    else if (m[4]) tokens.push({ text: m[4], line, ident: false });
  }
  return tokens;
}

/** Legge un nome qualificato a partire da i (a.b.C), saltando gli argomenti generici. */
function readQualified(t: Token[], i: number): { name: string; next: number } {
  const parts: string[] = [];
  while (i < t.length && t[i].ident) {
    parts.push(t[i].text);
    i++;
    if (t[i]?.text === '<') i = skipAngles(t, i);
    if (t[i]?.text === '.' && t[i + 1]?.ident) { i++; continue; }
    break;
  }
  return { name: parts.join('.'), next: i };
}

function skipAngles(t: Token[], i: number): number {
  let d = 0;
  for (; i < t.length; i++) {
    if (t[i].text === '<') d++;
    else if (t[i].text === '>') { d--; if (d === 0) return i + 1; }
    else if (t[i].text === ';' || t[i].text === '{') return i;
  }
  return i;
}

interface OpenType {
  index: number;
  bodyDepth: number;
  enumConstantsDone: boolean;
}

export function scanJava(src: string): JavaFile {
  const t = tokenize(stripJava(src));
  const file: JavaFile = { pkg: '', imports: [], types: [], usedNames: new Set() };

  let depth = 0;
  let parenDepth = 0;
  const stack: OpenType[] = [];
  let inInitializer = false;
  let pendingMethod: JavaMethod | null = null;
  let methodBody: { method: JavaMethod; depth: number } | null = null;
  // Dichiarazione di tipo in attesa della sua '{'.
  let pendingType: JavaType | null = null;

  for (let i = 0; i < t.length; i++) {
    const tok = t[i];
    const top = stack[stack.length - 1];

    // package e import (solo al livello del file)
    if (depth === 0 && tok.ident && tok.text === 'package' && t[i - 1]?.text !== '.') {
      const q = readQualified(t, i + 1);
      file.pkg = q.name;
      i = q.next;
      continue;
    }
    if (depth === 0 && tok.ident && tok.text === 'import') {
      let j = i + 1;
      const isStatic = t[j]?.text === 'static';
      if (isStatic) j++;
      const parts: string[] = [];
      let wildcard = false;
      while (j < t.length && t[j].text !== ';') {
        if (t[j].ident) parts.push(t[j].text);
        else if (t[j].text === '*') wildcard = true;
        j++;
      }
      file.imports.push({ name: parts.join('.'), isStatic, wildcard });
      i = j;
      continue;
    }

    // dichiarazione di tipo
    const isAnnotationDecl = tok.text === '@' && t[i + 1]?.text === 'interface';
    const isTypeKw =
      tok.ident &&
      (tok.text === 'class' || tok.text === 'interface' || tok.text === 'enum' || tok.text === 'record') &&
      t[i - 1]?.text !== '.' &&
      t[i - 1]?.text !== '@' &&
      t[i + 1]?.ident &&
      parenDepth === 0;
    if ((isTypeKw || isAnnotationDecl) && !pendingType) {
      // 'record' e 'enum' possono essere nomi di variabile: richiedi un nome seguito da { < ( extends implements
      const nameIdx = isAnnotationDecl ? i + 2 : i + 1;
      const after = t[nameIdx + 1]?.text;
      const looksLikeDecl = ['{', '<', '(', 'extends', 'implements', 'permits'].includes(after ?? '');
      if (t[nameIdx]?.ident && looksLikeDecl) {
        const kind: JavaTypeKind = isAnnotationDecl
          ? 'annotation'
          : (tok.text as JavaTypeKind);
        const name = t[nameIdx].text;
        const parent = stack.length ? stack[stack.length - 1].index : undefined;
        const path = parent !== undefined ? `${file.types[parent].path}.${name}` : name;
        pendingType = {
          name, path, kind, line: tok.line, endLine: tok.line,
          extends: [], implements: [], parentIndex: parent, methods: [],
        };
        // intestazione: extends / implements fino alla '{'
        let j = nameIdx + 1;
        let mode: 'none' | 'extends' | 'implements' | 'skip' = 'none';
        let pd = 0;
        while (j < t.length && !(t[j].text === '{' && pd === 0)) {
          const x = t[j];
          if (x.text === '(') pd++;
          else if (x.text === ')') pd--;
          else if (pd === 0) {
            if (x.text === '<') { j = skipAngles(t, j); continue; }
            if (x.text === 'extends') mode = 'extends';
            else if (x.text === 'implements') mode = 'implements';
            else if (x.text === 'permits') mode = 'skip';
            else if (x.ident && (mode === 'extends' || mode === 'implements')) {
              const q = readQualified(t, j);
              (mode === 'extends' ? pendingType.extends : pendingType.implements).push(q.name);
              file.usedNames.add(q.name.split('.')[0]);
              j = q.next;
              continue;
            }
          }
          if (x.ident && /^[A-Z]/.test(x.text)) file.usedNames.add(x.text);
          j++;
        }
        i = j - 1; // la '{' viene gestita sotto
        continue;
      }
    }

    if (tok.ident && /^[A-Z]/.test(tok.text) && !KEYWORDS.has(tok.text)) {
      file.usedNames.add(tok.text);
    }

    switch (tok.text) {
      case '(':
        parenDepth++;
        break;
      case ')':
        parenDepth = Math.max(0, parenDepth - 1);
        break;
      case '{': {
        if (pendingType) {
          depth++;
          file.types.push(pendingType);
          stack.push({ index: file.types.length - 1, bodyDepth: depth, enumConstantsDone: pendingType.kind !== 'enum' });
          pendingType = null;
          inInitializer = false;
          break;
        }
        if (top && depth === top.bodyDepth && parenDepth === 0 && pendingMethod && !inInitializer) {
          depth++;
          methodBody = { method: pendingMethod, depth };
          pendingMethod = null;
          break;
        }
        depth++;
        break;
      }
      case '}': {
        if (methodBody && depth === methodBody.depth) {
          methodBody.method.endLine = tok.line;
          methodBody = null;
        }
        depth = Math.max(0, depth - 1);
        if (top && depth < top.bodyDepth) {
          file.types[top.index].endLine = tok.line;
          stack.pop();
          inInitializer = false;
          pendingMethod = null;
        }
        break;
      }
      case ';':
        if (top && depth === top.bodyDepth && parenDepth === 0) {
          if (pendingMethod) { pendingMethod.endLine = tok.line; pendingMethod = null; }
          inInitializer = false;
          top.enumConstantsDone = true;
        }
        break;
      case '=':
        if (top && depth === top.bodyDepth && parenDepth === 0) inInitializer = true;
        break;
      default:
        if (
          top &&
          tok.ident &&
          depth === top.bodyDepth &&
          parenDepth === 0 &&
          !inInitializer &&
          !pendingMethod &&
          top.enumConstantsDone &&
          t[i + 1]?.text === '(' &&
          !KEYWORDS.has(tok.text) &&
          !['.', '@', 'new'].includes(t[i - 1]?.text ?? '')
        ) {
          const type = file.types[top.index];
          pendingMethod = {
            name: tok.text,
            line: tok.line,
            endLine: tok.line,
            isConstructor: tok.text === type.name,
          };
          type.methods.push(pendingMethod);
        }
    }
  }
  return file;
}
