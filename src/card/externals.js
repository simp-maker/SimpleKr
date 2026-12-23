import { FILL, View } from "../core/view.js";
import { parseJs } from "../parse/js.js";
import { tokenize } from "../parse/html.js";
import { findEjs, findMacros } from "../parse/macros.js";

// 카드가 다른 서버에서 불러오는 스크립트와 화면.
// 내려받은 코드는 카드의 한 칸처럼 분석하고 번역한 뒤, 저장할 때 압축해서 카드 안에 넣는다.

const HTTP = /^(https?:)?\/\//i;
/** 여러 카드가 같이 쓰는 라이브러리. 중국어 글이 거의 없고 자주 고쳐져서 그대로 두는 편이 낫다. */
export const isLibrary = (url) => /MagVarUpdate|\/mvu|\/npm\/|\/\+esm|JS-Slash-Runner|cdnjs|unpkg|esm\.sh|googleapis|jquery|lodash|tailwind/i.test(url);

/** 카드나 프리셋을 제작자의 새 버전으로 덮어쓰는 스크립트. 켜 두면 번역본이 원본으로 되돌아간다. */
export const isUpdater = (s) => {
  try {
    s = decodeURI(s);
  } catch {}
  return /自动更新(角色卡|预设|世界书)|importRaw(Character|Preset|Chat|Worldbook)/.test(s);
};

/** 주소의 마지막 두 마디: "变量结构/index.js" */
export function shortName(url) {
  let path = url.replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {}
  return path.split("/").filter(Boolean).slice(-2).join("/");
}

const literal = (n) => (n?.type === "Literal" && typeof n.value === "string" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : null);

function* nodes(ast) {
  const stack = [ast];
  while (stack.length) {
    const n = stack.pop();
    yield n;
    for (const k in n) {
      const v = n[k];
      if (Array.isArray(v)) {
        for (const x of v) if (x && typeof x.type === "string") stack.push(x);
      } else if (v && typeof v.type === "string") stack.push(v);
    }
  }
}

/** JS에서 외부 주소를 부르는 자리: [{ url, how, a, b, lit: [a, b], … }] (원문 위치) */
function jsRefs(view, text) {
  if (!/\bimport\b|\.load\b/.test(view.text)) return [];
  const { ast, error } = parseJs(view);
  if (error) return [];
  const at = (n) => [view.s[n.start], view.e[n.end - 1]];
  const out = [];
  for (const n of nodes(ast)) {
    if (n.type === "ImportDeclaration" && HTTP.test(n.source.value)) {
      const [a, b] = at(n);
      const names = n.specifiers.map((s) => (s.type === "ImportNamespaceSpecifier" ? null : [s.type === "ImportDefaultSpecifier" ? "default" : (s.imported.name ?? s.imported.raw), s.local.name]));
      const space = n.specifiers.find((s) => s.type === "ImportNamespaceSpecifier")?.local.name;
      out.push({ url: n.source.value, how: "import", a, b, lit: at(n.source), names: names.filter(Boolean), space });
    } else if (n.type === "ImportExpression" && HTTP.test(literal(n.source) ?? "")) {
      const [a, b] = at(n);
      out.push({ url: literal(n.source), how: "dynamic", a, b, lit: at(n.source) });
    } else if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.property.name === "load" && n.arguments.length < 3) {
      const url = literal(n.arguments[0]);
      if (!url || !HTTP.test(url) || /\s/.test(url.trim())) continue;
      const [a, b] = at(n);
      out.push({ url: url.trim(), how: "load", a, b, lit: at(n.arguments[0]), target: text.slice(...at(n.callee.object)), done: n.arguments[1] ? text.slice(...at(n.arguments[1])) : "" });
    }
  }
  return out;
}

export function findRefs(text, type) {
  if (!/https?:|\/\//.test(text)) return [];
  const root = View.root(text);
  if (type === "js") return jsRefs(root, text).sort((x, y) => x.a - y.a);
  if (!/<script|\.load\(/i.test(text)) return [];
  const v = root.collapse([...findEjs(text).map((r) => ({ ...r, kind: "ejs", raw: text.slice(r.a, r.b) })), ...findMacros(text).map((r) => ({ ...r, kind: "macro" }))]);
  const out = [];
  for (const k of tokenize(v.text, () => false)) {
    if (k.type !== "raw" || k.name !== "script") continue;
    const attr = (n) => {
      const x = k.tag.attrs.find((y) => y.name === n);
      return x && (x.va < 0 ? "" : v.text.slice(x.va, x.vb));
    };
    const src = attr("src");
    if (src && HTTP.test(src) && !src.includes(FILL)) {
      const x = k.tag.attrs.find((y) => y.name === "src");
      const close = /^<\/script[^>]*>/i.exec(v.text.slice(k.b, k.b + 40));
      if (close) out.push({ url: src, how: "script", module: /module/i.test(attr("type") || ""), late: attr("defer") !== undefined || attr("async") !== undefined, a: v.s[k.tag.a], b: v.e[k.b + close[0].length - 1], lit: [v.s[x.va], v.e[x.vb - 1]], attr: true });
    } else if (!/json|importmap|template/i.test(attr("type") || "") && k.b > k.a) out.push(...jsRefs(v.slice(k.a, k.b), text));
  }
  return out.sort((x, y) => x.a - y.a);
}

// ── 내려받기 ──
export async function download(url) {
  let res;
  try {
    res = await fetch(url.startsWith("//") ? "https:" + url : url, { signal: AbortSignal.timeout(30000), credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    throw new Error("내려받지 못했어요. 그 서버가 막혔거나 브라우저 접속을 허용하지 않아요. 파일을 직접 내려받아 '파일로 넣기'를 눌러 주세요.");
  }
  if (!res.ok) throw new Error(`내려받지 못했어요 (${res.status}). 주소가 없어졌을 수 있어요.`);
  return res.text();
}

/** 혼자서도 돌아가게 고친다: 상대 주소는 원래 서버의 전체 주소로 */
export function standalone(code, url, type) {
  code = code.replace(/^\ufeff/, "");
  if (type !== "js") return code;
  code = code.replace(/\n?\/\/[#@] ?sourceMappingURL=\S*\s*$/, "\n");
  const base = url.startsWith("//") ? "https:" + url : url;
  const { ast, error } = parseJs(View.root(code));
  if (error) return code;
  const edits = [];
  for (const n of nodes(ast)) {
    const src = /^(Import|Export\w*)Declaration$|^ImportExpression$/.test(n.type) ? n.source : null;
    const rel = src && literal(src);
    if (rel && /^\.{0,2}\//.test(rel) && !rel.startsWith("//")) edits.push([src.start, src.end, JSON.stringify(new URL(rel, base).href)]);
    if (n.type === "MemberExpression" && n.object.type === "MetaProperty" && !n.computed && n.property.name === "url") edits.push([n.start, n.end, JSON.stringify(base)]);
  }
  return apply(code, edits);
}

function apply(text, edits) {
  let out = "";
  let at = 0;
  for (const [a, b, t] of edits.sort((x, y) => x[0] - y[0])) {
    if (a < at) continue;
    out += text.slice(at, a) + t;
    at = b;
  }
  return out + text.slice(at);
}

// ── 카드 안에 넣기 ──
const b64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8190) s += btoa(String.fromCharCode(...bytes.subarray(i, i + 8190)));
  return s;
};
async function gzip(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return b64(new Uint8Array(await new Response(s).arrayBuffer()));
}

/** 압축을 풀어 글로 만드는 식. $ 나 {{ 가 없어서 실리태번의 정규식 치환과 매크로에 걸리지 않는다. */
const unpack = (z) => `(async b=>new Response(new Blob([Uint8Array.from(atob(b),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).text())("${z}")`;
const asModule = (z) => `${unpack(z)}.then(t=>import(URL.createObjectURL(new Blob([t],{type:"text/javascript"}))))`;
const memo = (url) => `/* SimpleKr: ${url.replace(/\*\//g, "").replace(/[${}]/g, "")} */`;

async function inlined(r, code) {
  if (r.how === "script") {
    if (r.module) return `<script type="module">${memo(r.url)}await ${asModule(await gzip(code))}</script>`;
    // 일반 스크립트는 그 자리에서 바로 실행돼야 해서 압축하지 않는다. defer 는 모듈로 감싸 순서를 지킨다.
    const raw = b64(new TextEncoder().encode(code));
    return `<script${r.late ? ' type="module"' : ""}>${memo(r.url)}{const s=document.createElement("script");s.textContent=new TextDecoder().decode(Uint8Array.from(atob("${raw}"),c=>c.charCodeAt(0)));document.head.append(s)}</script>`;
  }
  const z = await gzip(code);
  if (r.how === "dynamic") return `${memo(r.url)}${asModule(z)}`;
  if (r.how === "load") return `${memo(r.url)}((t,f)=>(${unpack(z)}.then(x=>{t.html(x);f&&t.each(function(){f.call(this,x,"success")}) }),t))(${r.target}${r.done ? "," + r.done : ""})`;
  const get = `await ${asModule(z)};`;
  if (r.space) return `${memo(r.url)}const ${r.space} = ${get}${r.names.length ? `const {${r.names.map(([i, l]) => `${i}: ${l}`)}} = ${r.space};` : ""}`;
  return `${memo(r.url)}${r.names.length ? `const {${r.names.map(([i, l]) => `${i}: ${l}`)}} = ` : ""}${get}`;
}

/** 글 안의 외부 주소를 번역한 코드(또는 새 주소)로 바꾼다. pick(url) -> { code } | { url } | null */
export async function embed(text, type, pick) {
  const edits = [];
  for (const r of findRefs(text, type)) {
    const got = await pick(r.url);
    if (!got) continue;
    if (got.url) edits.push([...r.lit, r.attr ? got.url.replace(/["'<>]/g, encodeURIComponent) : JSON.stringify(got.url)]);
    else edits.push([r.a, r.b, await inlined(r, got.code)]);
  }
  const out = apply(text, edits);
  if (edits.length && type === "js" && parseJs(View.root(out)).error) throw new Error("외부 스크립트를 넣은 뒤 문법이 깨졌어요.");
  return out;
}

/**
 * 저장할 칸별 글에 외부 코드를 넣는다. final: Map(칸 -> 글). 외부 코드 안에서 또 부르는 외부 코드도 차례로 넣는다.
 * 돌려주는 값: { count, bytes }
 */
export async function embedAll(doc, final) {
  const ext = doc.externals;
  if (!ext?.size) return { count: 0, bytes: 0 };
  const made = new Map();
  const used = new Set();
  const pick = async (url, trail = []) => {
    const x = ext.get(url);
    if (!x || trail.includes(url)) return null;
    used.add(url);
    if (x.newUrl) return { url: x.newUrl };
    if (!made.has(url)) made.set(url, embed(final.get(x.field), x.type, (u) => pick(u, [...trail, url])).then((code) => ({ code })));
    return made.get(url);
  };
  let bytes = 0;
  for (const f of doc.fields) {
    if (f.external) continue;
    const before = final.get(f);
    const after = await embed(before, f.type, pick);
    bytes += after.length - before.length;
    final.set(f, after);
  }
  return { count: used.size, bytes };
}

/** 내려받은 코드를 문서의 한 칸으로 넣는다 */
export function addExternal(doc, ref, text) {
  doc.externals ??= new Map();
  removeExternal(doc, ref.url);
  const type = ref.how === "load" || /^\s*<(!doctype|html|head|body|div|style|script|!--)/i.test(text) ? "text" : "js";
  const obj = { text: standalone(text, ref.url, type) };
  const field = { id: "ext:" + ref.url, section: "외부 스크립트", label: shortName(ref.url), part: "코드", obj, key: "text", kind: "ui", type, text: obj.text, external: ref.url };
  doc.fields.push(field);
  doc.externals.set(ref.url, { url: ref.url, type, field, newUrl: "" });
  return field;
}
export function removeExternal(doc, url) {
  doc.externals?.delete(url);
  const i = doc.fields.findIndex((f) => f.external === url);
  if (i >= 0) doc.fields.splice(i, 1);
}

/** 문서가 부르는 외부 주소 전부: [{ url, how, library, where, loaded }] */
export function listExternals(doc) {
  const out = new Map();
  for (const f of doc.fields)
    for (const r of findRefs(f.text, f.type)) {
      const x = out.get(r.url) || out.set(r.url, { ...r, library: isLibrary(r.url), updater: isUpdater(r.url), where: new Set(), loaded: !!doc.externals?.has(r.url) }).get(r.url);
      x.where.add(f.label);
    }
  return [...out.values()];
}
