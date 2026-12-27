// Rewrites a game's JavaScript so that every variable in it can be saved and put back, also the ones that
// only live inside a function. Nothing the game does changes, and line numbers stay the same.
//
//   function shop() { let gold = 3; return () => gold--; }
// becomes
//   function shop() { const $e2 = $G.env($e1, 2, 1, function(...) { reads or writes gold }); let gold = 3; return $G.fn(() => gold--, $e2); }
//
// Needs Node's own copy of the acorn parser, so the program that loads this must run with --expose-internals.
import { createRequire } from 'node:module';

const acorn = createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');
const AT_ONCE = new Set(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'reduce', 'reduceRight', 'sort', 'flatMap', 'from', 'toSorted']); // these call a function right away and do not keep it
const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';
const atOnce = (n, parent, key) => parent.type === 'CallExpression' && n.type !== 'FunctionDeclaration' && !n.async && !n.generator && (key === 'callee' || parent.callee.type === 'MemberExpression' && !parent.callee.computed && AT_ONCE.has(parent.callee.property.name));
const hasThis = (n) => { for (const [, q] of children(n)) if (q.type === 'ThisExpression' || q.type === 'Super' || (q.type === 'ArrowFunctionExpression' || !isFn(q) && !/^Class/.test(q.type)) && hasThis(q)) return true; return false; };
let sites = 0;

const names = (p, out = []) => { // the variables in a pattern such as { a, b: [c] }
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p.name);
  else if (p.type === 'ObjectPattern') for (const q of p.properties) names(q.type === 'RestElement' ? q.argument : q.value, out);
  else if (p.type === 'ArrayPattern') for (const q of p.elements) names(q, out);
  else if (p.type === 'AssignmentPattern') names(p.left, out);
  else if (p.type === 'RestElement') names(p.argument, out);
  return out;
};
const children = function* (n) { for (const k in n) { const v = n[k]; if (!v || typeof v !== 'object' || k === 'loc') continue; if (Array.isArray(v)) { for (const q of v) if (q?.type) yield [k, q]; } else if (v.type) yield [k, v]; } };

// Returns { text, top }: `top` lists the names declared at the top of the file.
export function weave(source, { module = false, file = 'script' } = {}) {
  const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true, allowReturnOutsideFunction: false });
  // At one place, first everything that ends there closes, from the inside out. Then what starts there opens, from the outside in.
  const edits = [], depths = new Map(), deep = (n, less = 0) => (depths.get(n) ?? 0) - less;
  const put = (at, text, depth, cut = 0) => edits.push({ at, order: depth, text, cut });
  const shut = (at, text, depth) => edits.push({ at, order: -1e6 - depth, text, cut: 0 });

  // First: which variables are there, and which of them do functions inside use?
  const scopes = new Map(); // node -> scope
  const make = (node, up, fn) => { const s = { node, up, fn, vars: new Map(), used: new Set(), decl: [] }; scopes.set(node, s); return s; };
  const add = (s, list, fixed) => { for (const n of list) if (!s.vars.has(n)) s.vars.set(n, fixed); };
  const root = make(ast, null, null), uses = [];
  const hoist = (s) => { while (s.up && !s.isFn) s = s.up; return s; };
  const declare = (s, body) => { // let, const, class and function belong to the block they are in
    for (const q of body) {
      const d = q.type === 'ExportNamedDeclaration' || q.type === 'ExportDefaultDeclaration' ? q.declaration : q;
      if (d?.type === 'VariableDeclaration' && d.kind !== 'var') for (const v of d.declarations) add(s, names(v.id), d.kind === 'const');
      else if (d?.type === 'ClassDeclaration' && d.id) add(s, [d.id.name], true);
      else if (d?.type === 'FunctionDeclaration' && d.id) { add(s, [d.id.name], false); s.decl.push(d.id.name); }
    }
  };
  const scan = (n, s, fn, parent, key) => {
    depths.set(n, deep(parent) + 1);
    if (isFn(n)) {
      const within = atOnce(n, parent, key) ? fn : n, own = make(n, s, within);
      own.isFn = true;
      for (const p of n.params) { add(own, names(p), false); scan(p, own, within, n, 'params'); }
      depths.set(n.body, deep(n) + 1);
      if (n.type === 'FunctionExpression' && n.id) own.self = n.id.name;
      if (n.body.type === 'BlockStatement') { declare(own, n.body.body); for (const q of n.body.body) scan(q, own, within, n.body, 'body'); } else scan(n.body, own, within, n, 'body');
      return;
    }
    if (n.type === 'Identifier') {
      if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
      if ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key' && !parent.computed) return;
      if (/^(Labeled|Break|Continue)Statement$/.test(parent.type) || /^(Import|Export)/.test(parent.type) && key !== 'declaration') return;
      uses.push([n.name, s, fn]);
      return;
    }
    if (n.type === 'VariableDeclarator' && n.init && isFn(n.init) && n.id.type === 'Identifier') n.init.$name = n.id.name;
    if (n.type === 'VariableDeclaration' && n.kind === 'var') for (const v of n.declarations) add(hoist(s), names(v.id), false);
    if (n.type === 'BlockStatement' || n.type === 'StaticBlock') { s = make(n, s, fn); if (n.type === 'StaticBlock') s.isFn = s.still = true; declare(s, n.body); }
    else if (n.type === 'SwitchStatement') { s = make(n, s, fn); s.still = true; for (const c of n.cases) declare(s, c.consequent); }
    else if (/^For/.test(n.type)) {
      s = make(n, s, fn);
      const d = n.type === 'ForStatement' ? n.init : n.left;
      if (d?.type === 'VariableDeclaration' && d.kind !== 'var') for (const v of d.declarations) add(s, names(v.id), d.kind === 'const');
    } else if (n.type === 'CatchClause') { s = make(n, s, fn); add(s, names(n.param), false); }
    for (const [k, q] of children(n)) scan(q, s, fn, n, k);
  };
  declare(root, ast.body);
  for (const q of ast.body) if (q.type === 'ImportDeclaration') for (const i of q.specifiers) root.imports = [...root.imports ?? [], i.local.name];
  for (const [k, q] of children(ast)) scan(q, root, null, ast, k);
  for (const [name, from, fn] of uses) for (let s = from; s; s = s.up) if (s.vars.has(name)) { if (s.fn !== fn) s.used.add(name); break; }

  // Then: give each of those scopes a record of its variables, and tell the functions in it which record is theirs.
  const top = [...root.vars.keys()];
  const listed = (s) => (s === root ? top : [...s.used]);
  for (const s of scopes.values()) {
    const list = s.still ? [] : listed(s);
    // Loop variables and the error in a catch are written down inside the block that follows.
    const body = /^For/.test(s.node.type) || s.node.type === 'CatchClause' ? s.node.body : null;
    if (body) { if (list.length) { const inner = scopes.get(body); if (inner) { for (const v of list) if (!inner.vars.has(v)) { inner.vars.set(v, s.vars.get(v)); inner.used.add(v); } } else { s.wrap = body; s.list = list; } } } else s.list = list;
  }
  for (const s of scopes.values()) if (!s.list?.length && s.used.size && !s.still && !/^For|Catch/.test(s.node.type)) s.list = [...s.used];
  for (const s of scopes.values()) if (s.list?.length) s.id = ++sites;
  const recordOf = (s) => { for (; s; s = s.up) if (s.id) return s; return null; };
  const open = (s) => {
    const up = recordOf(s.up), cases = s.list.map((v, i) => `case ${i}:${s.vars.get(v) ? '' : `if($w){${v}=$v;return}`}return ${v};`).join('');
    return `const $e${s.id}=$G.env(${up ? `$e${up.id}` : 'null'},${s.id},${s.list.length},function($k,$v,$w){switch($k){${cases}}});${s.decl.map((f) => `$G.fn(${f},$e${s.id});`).join('')}`;
  };
  const afterDirectives = (body, at) => { for (const q of body) { if (q.directive === undefined) break; at = q.end; } return at; };
  const meta = [];
  for (const s of scopes.values()) {
    if (!s.id) { const r = s.decl.length && !s.still && recordOf(s.up); if (r && s.node.type !== 'Program') { const b = s.node.body.body ?? s.node.body; const at = afterDirectives(b, (s.node.body.type ? s.node.body : s.node).start + 1); put(at, `;${s.decl.map((f) => `$G.fn(${f},$e${r.id});`).join('')}`, deep(s.node)); } continue; }
    meta.push([s.id, s.list, s === root ? 'top' : s.isFn ? 'function' : 'block', s.isFn ? s.node.id?.name ?? s.node.$name : null]);
    const n = s.node;
    if (n === ast) { const at = afterDirectives(ast.body, ast.body[0]?.type === 'ExpressionStatement' ? ast.body[0].start : 0); put(at, `;${open(s)}`, 0); }
    else if (s.wrap) { put(s.wrap.start, `{${open(s)}`, deep(s.wrap, 0.5)); shut(s.wrap.end, '}', deep(s.wrap, 0.5)); }
    else if (isFn(n) && n.body.type !== 'BlockStatement') { const arrow = source.lastIndexOf('=>', n.body.start) + 2; put(arrow, `{${open(s)}return(`, deep(n) + 0.5); shut(n.end, ')}', deep(n) + 0.5); }
    else { const block = isFn(n) ? n.body : n; put(afterDirectives(block.body, block.start + 1), `;${open(s)}`, deep(block)); }
  }

  const scopeAt = (n, up) => scopes.get(n) ?? up;
  let inSuper = false, secret = null, classes = 0; // the #names of the class we are in
  const visit = (n, s, parent, key) => {
    const r = recordOf(s), mark = r && `$e${r.id}`, outside = secret;
    const self = n.type === 'ArrowFunctionExpression' && hasThis(n) && !inSuper, wrap = () => { put(n.start, '$G.fn(', deep(n)); shut(n.end, `,${mark}${self ? ',this' : ''})`, deep(n)); }, before = inSuper;
    if (n.type === 'CallExpression' && n.callee.type === 'Super') inSuper = true; // there is no `this` yet
    if (n.type === 'ClassBody') { const c = ++classes; secret = new Map(outside); for (const q of n.body) if (q.key?.type === 'PrivateIdentifier') secret.set(q.key.name, `$p${c}_${q.key.name}`); }
    if (n.type === 'PrivateIdentifier') { const name = secret?.get(n.name) ?? `$p_${n.name}`; put(n.start, parent.type === 'BinaryExpression' ? `"${name}"` : name, deep(n), n.end - n.start); }
    if (n.type === 'AwaitExpression') { put(n.start + 5, ' $G.wait((', deep(n)); shut(n.end, '))', deep(n)); }
    if (mark || self) {
      const direct = (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') && !(parent.type === 'MethodDefinition' || parent.type === 'Property' && (parent.method || parent.kind !== 'init'));
      const inPattern = key === 'params';
      if (direct && !atOnce(n, parent, key) && !inPattern) wrap();
      if (n.type === 'ClassExpression') wrap();
      if (n.type === 'ObjectExpression' && n.properties.some((p) => p.method || p.kind === 'get' || p.kind === 'set')) wrap();
      if (n.type === 'ClassDeclaration' && n.id && !(parent.type === 'ExportDefaultDeclaration')) shut(n.end, `;$G.fn(${n.id.name},${mark});`, deep(n));
    }
    const inner = scopeAt(n, s);
    // What a function's parameters start out as is worked out before its own record exists.
    for (const [k, q] of children(n)) visit(q, isFn(n) && k === 'params' || /^For/.test(n.type) && k !== 'body' ? s : inner, n, k);
    secret = outside; inSuper = before;
  };
  for (const [k, q] of children(ast)) visit(q, root, ast, k);

  edits.sort((a, b) => a.at - b.at || a.order - b.order);
  let out = '', at = 0;
  for (const e of edits) { if (e.at > at) { out += source.slice(at, e.at); at = e.at; } out += e.text; at += e.cut; }
  return { text: out + source.slice(at), top, meta };
}
