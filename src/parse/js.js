import { parse } from "acorn";
import { hasSrc, SRC } from "../core/cjk.js";
import { Builder, FILL } from "../core/view.js";

const BASE = {
  ecmaVersion: "latest",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
  allowImportExportEverywhere: true,
  allowSuperOutsideMethod: true,
  allowHashBang: true,
};

/**
 * 접힌 덩어리가 섞인 코드를 파싱한다. <% if … %> 같은 제어문은 세미콜론이나 빈칸으로,
 * 값이 되는 덩어리는 식별자로 보고 차례로 시도한다. 전부 실패하면 { error }.
 */
export function parseJs(view) {
  const text = view.text;
  const tries = [text];
  if (text.includes(FILL)) {
    const swap = (stmt, value) =>
      text.replaceAll(FILL, (_, i) => {
        const at = view.atom(i);
        return at?.kind === "ejs" && !/^<%[-=]/.test(at.raw || "") ? stmt : value;
      });
    tries.push(swap(";", FILL), swap(" ", FILL), swap(";", ";"), swap(" ", " "));
  }
  let error;
  for (const src of tries)
    for (const sourceType of ["module", "script"]) {
      const comments = [];
      const tokens = [];
      try {
        return { ast: parse(src, { ...BASE, sourceType, onComment: comments, onToken: tokens }), comments, tokens };
      } catch (e) {
        error ??= e;
      }
    }
  return { error };
}

const ESC = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

/** 따옴표 안쪽 [a,b) 를 해독해서 bd에 쌓는다 */
function decodeInto(bd, view, a, b) {
  const t = view.text;
  for (let i = a; i < b; ) {
    if (t[i] !== "\\") {
      bd.push(view, i, i + 1, t[i++]);
      continue;
    }
    const m = /^\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[\s\S]))/i.exec(t.slice(i, i + 12));
    if (!m) {
      bd.push(view, i, i + 1, t[i++]);
      continue;
    }
    const hex = m[1] || m[2] || m[3];
    const end = i + m[0].length;
    if (hex) bd.push(view, i, end, m[1] ? String.fromCodePoint(parseInt(hex, 16)) : String.fromCharCode(parseInt(hex, 16)));
    else if (!/[\r\n\u2028\u2029]/.test(m[4])) bd.push(view, i, end, ESC[m[4]] ?? m[4]);
    i = end;
  }
}

const encoder = (q) => (x) => {
  x = x.replaceAll("\\", "\\\\").replaceAll(q, "\\" + q).replace(/<\/(script|style)/gi, "<\\/$1");
  return q === "`"
    ? x.replaceAll("${", "\\${")
    : x.replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
};

const isStr = (n) => n.type === "Literal" && typeof n.value === "string";

export function literalView(view, node) {
  const q = view.text[node.start];
  const bd = new Builder();
  decodeInto(bd, view, node.start + 1, node.end - 1);
  return bd.done((x) => view.enc(encoder(q)(x)));
}

export function templateView(view, node, src) {
  const bd = new Builder();
  node.quasis.forEach((quasi, i) => {
    decodeInto(bd, view, quasi.start, quasi.end);
    const next = node.quasis[i + 1];
    if (next) {
      bd.pushAtom(view.s[quasi.end], view.e[next.start - 1], { kind: "expr", hint: src(quasi.end, next.start) });
    }
  });
  return bd.done((x) => view.enc(encoder("`")(x)));
}

const isRaw = (n) => n.type === "TaggedTemplateExpression" && n.tag.type === "MemberExpression" && n.tag.object.name === "String" && n.tag.property.name === "raw";

/** String.raw`…`: 역슬래시가 글자 그대로라서 풀지도 되돌리지도 않는다 */
function rawView(view, node, src) {
  const bd = new Builder();
  node.quasis.forEach((q, i) => {
    for (let k = q.start; k < q.end; k++) bd.push(view, k, k + 1, view.text[k]);
    const next = node.quasis[i + 1];
    if (next) bd.pushAtom(view.s[q.end], view.e[next.start - 1], { kind: "expr", hint: src(q.end, next.start) });
  });
  // 백틱과 ${ 는 적을 방법이 없으므로 비슷한 글자로 바꾼다
  return bd.done((x) => view.enc(x.replaceAll("`", "'").replaceAll("${", "$ {").replace(/\\+$/, "")));
}

/** 'a' + n + 'b' 처럼 이어 붙인 문자열을 한 문장으로 합친다. 따옴표가 다르면 거기서 끊는다. */
export function concatViews(view, leaves, src) {
  const out = [];
  let run = [];
  const strs = leaves.filter(isStr);
  const flush = () => {
    if (!run.length) return;
    const bd = new Builder();
    run.forEach((n, i) => {
      if (i) {
        const p = run[i - 1];
        const between = src(p.end, n.start).trim().replace(/^\+|\+$/g, "").trim();
        if (between) bd.pushAtom(view.s[p.end - 1], view.e[n.start], { kind: "expr", hint: between });
      }
      decodeInto(bd, view, n.start + 1, n.end - 1);
    });
    const q = view.text[run[0].start];
    const v = bd.done((x) => view.enc(encoder(q)(x)));
    // 앞뒤에 이어 붙는 식이 있으면 끝의 낱말은 이름의 일부일 수 있다
    v.openStart = leaves.indexOf(run[0]) > 0;
    v.openEnd = leaves.indexOf(run.at(-1)) < leaves.length - 1;
    out.push(v);
    run = [];
  };
  for (const n of strs) {
    if (run.length && view.text[n.start] !== view.text[run[0].start]) flush();
    run.push(n);
  }
  flush();
  return out;
}

// ── 문법 트리 훑기 ─────────────────────────────────────────────

const kids = (n) => {
  const out = [];
  for (const k in n) {
    if (k === "type" || k === "start" || k === "end" || k === "parent") continue;
    const v = n[k];
    if (Array.isArray(v)) {
      for (const x of v) if (x && typeof x.type === "string") out.push(x);
    } else if (v && typeof v.type === "string") out.push(v);
  }
  return out;
};

const isFn = (n) => /Function/.test(n.type);
const unwrap = (n) => (n?.type === "ChainExpression" ? n.expression : n);

/** 부모 연결 + 변수 범위 분석. 변수마다 "이름으로 쓰이는가(key)"를 표시할 자리를 만든다. */
function link(ast) {
  const all = [];
  const scopeOf = new Map();
  const declare = (scope, pat, extra) => {
    if (!pat) return;
    if (pat.type === "Identifier") {
      const b = scope.vars.get(pat.name) || { name: pat.name, root: !scope.up };
      Object.assign(b, extra);
      scope.vars.set(pat.name, b);
    } else if (pat.type === "ObjectPattern") pat.properties.forEach((p) => declare(scope, p.value || p.argument));
    else if (pat.type === "ArrayPattern") pat.elements.forEach((p) => declare(scope, p));
    else if (pat.type === "AssignmentPattern") declare(scope, pat.left);
    else if (pat.type === "RestElement") declare(scope, pat.argument);
  };
  const stack = [[ast, null, { vars: new Map(), up: null, fn: true }]];
  while (stack.length) {
    const [n, parent, outer] = stack.pop();
    n.parent = parent;
    all.push(n);
    let scope = outer;
    if (n.type === "FunctionDeclaration" && n.id) declare(outer, n.id, { fn: n, global: true });
    if (n.type === "ClassDeclaration" && n.id) declare(outer, n.id);
    if (isFn(n) || /^(BlockStatement|For\w*Statement|CatchClause|SwitchStatement|StaticBlock)$/.test(n.type)) {
      scope = { vars: new Map(), up: outer, fn: isFn(n) };
      if (isFn(n)) {
        if (n.id) declare(scope, n.id, { fn: n });
        n.params.forEach((p) => declare(scope, p));
      }
      if (n.type === "CatchClause") declare(scope, n.param);
    }
    if (n.type === "VariableDeclaration") {
      let s = scope;
      if (n.kind === "var") while (!s.fn && s.up) s = s.up;
      for (const d of n.declarations) declare(s, d.id, { ...(d.init && isFn(d.init) && { fn: d.init }), ...(n.kind === "var" && { global: true }) });
    }
    if (/^Import\w*Specifier$/.test(n.type)) declare(scope, n.local);
    scopeOf.set(n, scope);
    const c = kids(n);
    for (let i = c.length - 1; i >= 0; i--) stack.push([c[i], n, scope]);
  }
  const free = new Map();
  const binding = (id) => {
    for (let s = scopeOf.get(id); s; s = s.up) if (s.vars.has(id.name)) return s.vars.get(id.name);
    if (!free.has(id.name)) free.set(id.name, { name: id.name, free: true });
    return free.get(id.name);
  };
  return { all, binding };
}

const words = (s) => new Set(s.trim().split(/\s+/));

const COMPARE = words("includes indexOf lastIndexOf startsWith endsWith match matchAll search test localeCompare split");
const SELECT = words(
  "querySelector querySelectorAll getElementById getElementsByClassName getElementsByName getElementsByTagName closest matches find filter children siblings parents parentsUntil is not has hasClass addClass removeClass toggleClass next prev contains",
);
const KEY0 = words(
  "getItem setItem removeItem getAttribute removeAttribute hasAttribute hasOwnProperty hasOwn has get set delete add unset update attr removeAttr data removeData prop css addEventListener removeEventListener on off once one trigger emit dispatchEvent getVariables getvar setvar getVariable setVariable incvar decvar addvar delvar getLocalVar setLocalVar getGlobalVar setGlobalVar getMessageVar setMessageVar incLocalVar incGlobalVar incMessageVar decLocalVar decGlobalVar decMessageVar delLocalVar delGlobalVar delMessageVar insvar insertLocalVar insertGlobalVar insertMessageVar patchVariables getPromptsInjected hasPromptsInjected eventOn eventOnce eventMakeFirst eventMakeLast eventEmit eventRemoveListener eventClearEvent getButtonEvent getScriptButtons createElement createElementNS import require fetch load importScript getComputedStyle supports CustomEvent Event URL Worker registerMacro substituteRegex createRegex",
);
// 월드인포, 카드, 프리셋, 스크립트를 제목으로 찾는 함수. 그 제목은 카드 밖의 이름이라 절대 바꾸지 않는다.
const TITLES = words(
  "getwi getWorldInfo getWorldInfoData activewi activateWorldInfo getchar getCharData getChara getpreset getPresetPrompt getqr getQuickReply getQuickReplyData getPreset loadPreset replacePreset updatePresetWith getLorebookEntries getLorebookSettings setLorebookEntries setChatLorebook createLorebook deleteLorebook createLorebookEntries deleteLorebookEntries getWorldbook getWorldbookNames createWorldbook deleteWorldbook replaceWorldbook updateWorldbookWith createOrReplaceWorldbook createWorldbookEntries deleteWorldbookEntries rebindCharWorldbooks rebindChatWorldbook getOrCreateChatWorldbook loadWorldInfo saveWorldInfo getScriptIdByName getTavernRegexes replaceTavernRegexes",
);
const PATHLIKE = words("get set has unset update getvar setvar incvar decvar addvar delvar getVariable setVariable getLocalVar setLocalVar getGlobalVar setGlobalVar getMessageVar setMessageVar incLocalVar incGlobalVar incMessageVar decLocalVar decGlobalVar decMessageVar delLocalVar delGlobalVar delMessageVar insvar insertLocalVar insertGlobalVar insertMessageVar patchVariables getVariables add assign remove insert");
// 키워드로 월드인포를 부르는 함수: 부르는 말 -> 키워드가 든 인자 번호
const WIKEYS = new Map([["activateWorldInfoByKeywords", 0], ["getWorldInfoActivatedData", 1], ["selectActivatedEntries", 1]]);
// Prompt Template 이 넘겨주는 채팅 글
const CHAT = words("lastUserMessage lastCharMessage matched_message generateBuffer");
const ENUMS = words("enum literal picklist nativeEnum discriminatedUnion keyof pick omit record_key");
const SLASH = words("triggerSlash triggerSlashWithResult executeSlashCommands executeSlashCommandsWithOptions STscript");
const SHOW = words(
  "alert confirm prompt toast info success warning error text html append prepend after before appendTo prependTo replaceWith createTextNode describe callGenericPopup Popup show input insertAdjacentHTML createTextVNode",
);
const SHOW_KEYS = words("title label text desc description tooltip placeholder message content header heading subtitle tip tips hint caption summary html okButton cancelButton confirmText cancelText buttonText emptyText note");
const ID_KEYS = words("id key type event path field class className selector url src href icon role uid uuid code slug kind mode");
const SHOW_PROPS = words("textContent innerText innerHTML outerHTML title placeholder alt ariaLabel label");
const LOCK_PROPS = words("className id href src name type cssText htmlFor event key");
const ATTR_SHOW = words("title placeholder alt aria-label label data-tooltip data-tip data-title data-original-title");

const calleeName = (c) => {
  c = unwrap(c);
  if (c.type === "Identifier") return c.name;
  if (c.type === "MemberExpression") return c.computed ? (isStr(c.property) ? c.property.value : "") : c.property.name || "";
  return "";
};
const calleeObj = (c) => {
  c = unwrap(c);
  return c.type === "MemberExpression" ? unwrap(c.object) : null;
};
const propName = (k, computed) => (computed ? (isStr(k) ? k.value : "") : (k.name ?? String(k.value ?? "")));

/** 호출의 i번째 인자가 "이름" 자리인가. 'lock:이유' | 'show' | 'log' | null */
function argRole(call, i, mode) {
  const ejs = mode === "ejs";
  const name = calleeName(call.callee);
  const obj = calleeObj(call.callee);
  const objName = obj?.type === "Identifier" ? obj.name : obj?.type === "MemberExpression" ? propName(obj.property, obj.computed) : "";
  const a0 = call.arguments[0];
  if (objName === "console") return "log";
  if (/^toastr$/i.test(objName)) return "show";
  if (name === "Error" || /Error$/.test(name)) return SRC === "en" ? "log" : "auto"; // 영어 오류 글은 대개 개발자용이다
  if (SLASH.has(name)) return "lock:slash";
  if (name === "$" || name === "jQuery") {
    const s = a0 && (isStr(a0) ? a0.value : a0.type === "TemplateLiteral" ? a0.quasis[0].value.raw : a0.type === "BinaryExpression" ? "<" : "");
    return i === 0 && !/^\s*</.test(s) ? "lock:selector" : "show";
  }
  if (name === "setAttribute" || name === "attr") {
    if (i === 0) return "lock:attr";
    return isStr(a0) && ATTR_SHOW.has(a0.value) ? "show" : "lock:attr";
  }
  if (name === "css" || name === "data" || name === "addClass" || name === "removeClass" || name === "toggleClass") return "lock:attr";
  if (/^(add|remove|toggle|contains|replace)$/.test(name) && objName === "classList") return "lock:selector";
  if (mode === "mvu" && objName === "_") return i === 0 ? "lock:path" : "auto"; // _.set('경로', 옛 값, 새 값)
  if (objName === "_" || objName === "lodash") {
    if (/^(get|set|has|unset|update|result|invoke|pick|omit|hasIn|setWith)$/.test(name)) return i === 0 ? null : i === 1 || /pick|omit/.test(name) ? "lock:path" : "auto";
    if (/By$|^(map|filter|find|some|every|property|matchesProperty|groupBy|orderBy)$/.test(name)) return "lock:path";
  }
  if (WIKEYS.get(name) === i) return "lock:wikey";
  if (TITLES.has(name) || WIKEYS.has(name)) return "lock:title";
  if (name === "matchChatMessages") return i === 0 ? "lock:chat" : null;
  if (name === "activateRegex") return i === 0 ? "lock:regex" : "show";
  if (name === "getMvuVariable" || name === "setMvuVariable") return i === 1 ? "lock:path" : "auto";
  if (name === "injectPrompt") return i === 0 ? "lock:key" : i === 1 ? "show" : "auto";
  if (ejs && name === "define") return i === 0 ? "lock:title" : "auto";
  if (ejs && name === "print") return "show";
  if (ejs && name === "execute") return "lock:slash";
  if (COMPARE.has(name) && i === 0 && obj?.type === "Identifier" && CHAT.has(objName)) return "lock:chat";
  if (name === "RegExp") return i === 0 ? "lock:regex" : "lock:id";
  if ((name === "replace" || name === "replaceAll") && i === 0) return "lock:probe";
  if (COMPARE.has(name)) return i === 0 ? "lock:probe" : null;
  if (ENUMS.has(name)) return "lock:enum";
  if (/^(prefault|default|catch)$/.test(name) && call.callee.type === "MemberExpression") return "default";
  if (name === "insertAdjacentHTML") return i === 1 ? "show" : "lock:attr";
  if (SELECT.has(name)) return i === 0 ? "lock:selector" : null;
  if (KEY0.has(name)) {
    return i > 0 ? "auto" : PATHLIKE.has(name) ? "lock:path" : "lock:key";
  }
  if ((name === "parse" && objName === "JSON") || name === "parseJSON") return "lock:json";
  if (SHOW.has(name)) return "show";
  return null;
}

const VIEWERS = words("forEach map filter some every find findIndex flatMap reduce");

// 문자열이 흘러가 닿는 자리의 종류. key 변수 이름 | title 월드인포 제목 | inject 월드인포를 켜는 데 쓸 수 있는 주입 글
const KINDS = ["title", "key", "inject"]; // 겹치면 앞의 것이 이긴다
const ROLE = { title: "lock:title", inject: "inject", key: "lock:key" };
/** 표시된 종류를 역할로. 제목으로도 변수 이름으로도 쓰이면 어느 쪽도 바꿀 수 없다. */
const roleOf = (x, pre = "") => (!x ? "" : x[pre + "title"] && x[pre + "key"] ? "lock:compare" : (KINDS.filter((k) => x[pre + k]).map((k) => ROLE[k])[0] ?? ""));
const fnOf = (n) => {
  while (n && !isFn(n)) n = n.parent;
  return n;
};

/** 문자열이 이름 자리로 흘러가는 변수를 찾는다: data[k], getvar(k), names.forEach(k => data[k]), f(k), return k … */
function flow({ all, binding, ejs }) {
  const props = new Map(); // 속성 이름 -> 표시
  const lists = new Map(); // 배열이나 표가 든 속성 이름 -> 표시
  let changed = true;
  const mark = (x, k) => {
    if (x && !x[k]) changed = x[k] = true;
  };
  const addProp = (map, name, k) => {
    if (!name || name.length < 3) return;
    if (!map.has(name)) map.set(name, {});
    mark(map.get(name), k);
  };
  const sink = (n, kind = "key") => {
    n = unwrap(n);
    if (!n) return;
    if (n.type === "Identifier") mark(binding(n), kind);
    else if (n.type === "MemberExpression") n.computed ? listSink(n.object, kind) : addProp(props, n.property.name, kind);
    else if (n.type === "ConditionalExpression") sink(n.consequent, kind), sink(n.alternate, kind);
    else if (n.type === "LogicalExpression" || (n.type === "BinaryExpression" && n.operator === "+")) sink(n.left, kind), sink(n.right, kind);
    else if (n.type === "TemplateLiteral") n.expressions.forEach((x) => sink(x, kind));
    else if (n.type === "CallExpression" && n.callee.type === "Identifier") mark(binding(n.callee).fn, "ret_" + kind);
    else if (n.type === "AwaitExpression") sink(n.argument, kind);
  };
  /** 배열의 원소나 표의 값이 이름 자리로 간다. idx: 짝 배열에서 몇 번째 원소인지 */
  const listSink = (n, kind, idx = "") => {
    n = unwrap(n);
    const k = `arr${idx}_${kind}`;
    if (n.type === "Identifier") mark(binding(n), k);
    else if (n.type === "MemberExpression" && !n.computed) addProp(lists, n.property.name, k);
    else if (n.type === "ArrayExpression" || n.type === "ObjectExpression") mark(n, k);
  };
  const params = (p, src) => {
    if (!p) return;
    for (const kind of KINDS) {
      const on = (id) => id?.type === "Identifier" && binding(id)[kind];
      if (on(p)) listSink(src, kind);
      if (p.type === "ArrayPattern") p.elements.forEach((el, i) => on(el) && listSink(src, kind, i));
    }
  };
  const calls = all.filter((n) => n.type === "CallExpression" || n.type === "NewExpression");
  const members = all.filter((n) => n.type === "MemberExpression" && n.computed);
  const pats = all.filter((n) => n.type === "ObjectPattern");
  const inits = all.filter((n) => n.type === "VariableDeclarator" && n.init && n.id.type === "Identifier").map((n) => [n.id, n.init]);
  for (const n of all) if (n.type === "AssignmentExpression" && n.left.type === "Identifier") inits.push([n.left, n.right]);
  const props0 = all.filter((n) => n.type === "Property" && !n.computed && n.parent.type === "ObjectExpression");
  const returns = all.filter((n) => n.type === "ReturnStatement" && n.argument).map((n) => [fnOf(n), n.argument]);
  for (const n of all) if (n.type === "ArrowFunctionExpression" && n.expression) returns.push([n, n.body]);
  const fors = all.filter((n) => n.type === "ForOfStatement");
  const ins = all.filter((n) => n.type === "BinaryExpression" && n.operator === "in");
  members.forEach((n) => sink(n.property));
  ins.forEach((n) => sink(n.left));
  for (const p of props0) {
    const k = injectKind(p);
    if (k) sink(p.value, k);
  }
  for (let round = 0; changed && round < 8; round++) {
    changed = false;
    for (const c of calls) {
      c.arguments.forEach((a, i) => {
        const r = argRole(c, i, ejs);
        if (r && /^lock:(path|key|selector|enum|title)/.test(r)) sink(a, r === "lock:title" ? "title" : "key");
      });
      const callee = unwrap(c.callee);
      if (callee.type === "Identifier") {
        const fn = binding(callee).fn;
        fn?.params.forEach((p, i) => {
          const id = p.type === "AssignmentPattern" ? p.left : p;
          if (id.type === "Identifier") for (const k of KINDS) if (binding(id)[k]) sink(c.arguments[i], k);
        });
      }
      const cb = c.arguments[0];
      if (callee.type === "MemberExpression" && VIEWERS.has(calleeName(callee)) && cb && isFn(cb)) params(cb.params[calleeName(callee) === "reduce" ? 1 : 0], callee.object);
    }
    for (const f of fors) params(f.left.type === "VariableDeclaration" ? f.left.declarations[0].id : f.left, f.right);
    for (const [id, init] of inits) {
      const b = binding(id);
      for (const k of KINDS) {
        if (b[k]) sink(init, k);
        if (b["arr_" + k]) listSink(init, k);
      }
    }
    for (const [fn, x] of returns) for (const k of KINDS) if (fn?.["ret_" + k]) sink(x, k);
    for (const p of props0) {
      const name = propName(p.key);
      for (const k of KINDS) if (props.get(name)?.[k]) sink(p.value, k);
    }
    for (const p of pats)
      for (const pr of p.properties) {
        const v = pr.value?.type === "AssignmentPattern" ? pr.value.left : pr.value;
        if (v?.type === "Identifier" && !pr.computed) for (const k of KINDS) if (binding(v)[k]) addProp(props, propName(pr.key), k);
      }
  }
  return { props, lists };
}

/** injectPrompts([{ content }]) 의 content 인가. position 이 none 이면 월드인포를 켜는 데만 쓰는 글이다. */
function injectKind(p) {
  if (propName(p.key, p.computed) !== "content" || p.parent.type !== "ObjectExpression") return "";
  const sib = (name) => p.parent.properties.find((x) => x.key && propName(x.key, x.computed) === name)?.value;
  let n = p.parent.parent;
  if (n?.type === "ArrayExpression") n = n.parent;
  const inject = (n?.type === "CallExpression" && calleeName(n.callee) === "injectPrompts") || (n?.type === "Property" && propName(n.key, n.computed) === "injects") || sib("should_scan");
  return !inject ? "" : sib("position")?.value === "none" ? "title" : "inject";
}

/** 문자열 노드가 놓인 자리를 보고 번역할 글인지 이름인지 정한다 */
function classify(node, env) {
  const { binding, props, lists } = env;
  let n = node;
  let inArray = -1;
  let depth = 0;
  for (let p = n.parent; p; n = p, p = p.parent) {
    switch (p.type) {
      case "ImportDeclaration":
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
      case "ImportExpression":
      case "ImportAttribute":
        return "lock:import";
      case "Property":
      case "PropertyDefinition":
      case "MethodDefinition": {
        const k = propName(p.key, p.computed);
        // 빌드 도구가 끼워 넣은 소스맵. 실행되지 않는 원본 사본이라 읽지도 바꾸지도 않는다
        if (p.parent.type === "ObjectExpression" && p.parent.properties.some((x) => x.key && propName(x.key, x.computed) === "sourcesContent")) return "skip";
        if (p.key === n) return "lock:key";
        // JSON Patch: { op: 'replace', path: '/角色/好感度', value }
        if (/^(path|from)$/.test(k) && p.parent.type === "ObjectExpression" && p.parent.properties.some((x) => x.key && propName(x.key) === "op")) return "lock:path";
        const inject = !depth && injectKind(p);
        const role = inject ? ROLE[inject] : roleOf(p.parent, "arr_") || (depth ? roleOf(lists.get(k), "arr_") : roleOf(props.get(k))) || objRole(p.parent, env);
        if (role) return role;
        if (SHOW_KEYS.has(k)) return "show";
        if (ID_KEYS.has(k)) return "lock:id";
        return "auto";
      }
      case "MemberExpression":
        if (p.computed && p.property === n) return "lock:key";
        // ['a','b'].includes(x), '…'.replace()
        if (p.object === n && n.type === "ArrayExpression" && p.parent.type === "CallExpression" && COMPARE.has(calleeName(p))) return "lock:compare";
        if (p.object === n && n.type === "ArrayExpression") return roleOf(n, `arr${inArray}_`) || roleOf(n, "arr_") || "auto";
        return "auto";
      case "BinaryExpression":
        if (/^([!=]==?|[<>]=?|in|instanceof)$/.test(p.operator)) return isDomText(p.left === n ? p.right : p.left) ? "lock:domtext" : "lock:compare";
        continue;
      case "SwitchCase":
        return p.test === n ? "lock:compare" : "auto";
      case "AssignmentExpression": {
        if (p.right !== n) return "auto";
        const l = p.left;
        if (l.type === "Identifier") return roleOf(binding(l), depth ? "arr_" : "") || "auto";
        const k = l.type === "MemberExpression" ? propName(l.property, l.computed) : "";
        if (SHOW_PROPS.has(k)) return "show";
        if (props.has(k) && roleOf(props.get(k)) !== "lock:key") return roleOf(props.get(k));
        if (LOCK_PROPS.has(k) || props.has(k)) return "lock:attr";
        return "auto";
      }
      case "VariableDeclarator": {
        if (p.id.type !== "Identifier") return "auto";
        const b = binding(p.id);
        return (depth ? roleOf(b, "arr_") || roleOf(b, `arr${inArray}_`) : roleOf(b)) || "auto";
      }
      case "AssignmentPattern":
        return (p.left.type === "Identifier" && roleOf(binding(p.left))) || "auto";
      case "ArrayExpression":
        if (depth) inArray = p.elements.indexOf(n) >= 0 && n.type !== "ArrayExpression" ? p.elements.indexOf(n) : inArray;
        else inArray = p.elements.indexOf(n);
        depth++;
        if (roleOf(p, "arr_")) return roleOf(p, "arr_");
        continue;
      case "CallExpression":
      case "NewExpression": {
        const i = p.arguments.indexOf(n);
        if (i < 0) return "auto";
        const callee = unwrap(p.callee);
        if (callee.type === "Identifier") {
          const par = binding(callee).fn?.params[i];
          const id = par?.type === "AssignmentPattern" ? par.left : par;
          if (id?.type === "Identifier" && roleOf(binding(id))) return roleOf(binding(id));
        }
        return argRole(p, i, env.ejs) || "auto";
      }
      case "TaggedTemplateExpression":
        return p.tag.type === "Identifier" && /^(html|t|i18n|dedent|outdent|stripIndents?)$/.test(p.tag.name) ? "show" : /css/i.test(calleeName(p.tag)) ? "css" : "lock:tagged";
      case "ConditionalExpression":
        if (p.test === n) return "auto";
        continue;
      case "TemplateLiteral":
        continue; // `${a ? "갑" : "을"}` 은 바깥 문자열이 놓인 자리를 따른다
      case "ReturnStatement":
        return roleOf(fnOf(p), "ret_") || "auto";
      case "ArrowFunctionExpression":
        return (p.body === n && roleOf(p, "ret_")) || "auto";
      case "ExpressionStatement":
        return "auto";
      case "LogicalExpression":
      case "SequenceExpression":
      case "ChainExpression":
      case "SpreadElement":
        continue;
      default:
        return "auto";
    }
  }
  return "auto";
}

/** const 표 = { a: "제목" }; getwi(표[x]) 처럼 표의 값이 이름 자리로 가는가 */
function objRole(obj, { binding }) {
  const p = obj.parent;
  return p.type === "VariableDeclarator" && p.id.type === "Identifier" ? roleOf(binding(p.id), "arr_") : "";
}

/** el.textContent, $(x).text() 처럼 화면에 보이는 글을 읽는 식인가 */
function isDomText(n) {
  n = unwrap(n);
  while (n.type === "CallExpression" && /^(trim|toString|toLowerCase)$/.test(calleeName(n.callee))) n = calleeObj(n.callee);
  if (n?.type === "CallExpression") return /^(text|html)$/.test(calleeName(n.callee)) && !n.arguments.length;
  return n?.type === "MemberExpression" && /^(textContent|innerText|innerHTML)$/.test(propName(n.property, n.computed));
}

const leavesOf = (n) => (n.type === "BinaryExpression" && n.operator === "+" ? [...leavesOf(n.left), n.right] : [n]);

/**
 * JS를 파싱해서 중국어 문자열마다 onString(view, role)을 부른다.
 * onName(view, 이유, 줄임 표기인지): 객체 키 등 문자열이 아닌 이름. onRegex(본문 view). onGlobal(이름). onComment(view).
 */
export function walkJs(view, h) {
  const parsed = parseJs(view);
  if (parsed.error) return parsed;
  const env = link(parsed.ast);
  env.ejs = h.mode;
  Object.assign(env, flow(env));
  const src = (a, b) => h.raw(view, a, b);
  const done = new Set();
  for (const n of env.all) {
    if (n.type === "Identifier") {
      if (!hasSrc(n.name)) continue;
      const p = n.parent;
      const isKey = (p.type === "MemberExpression" && p.property === n && !p.computed) || (/^(Property|PropertyDefinition|MethodDefinition)$/.test(p.type) && p.key === n && !p.computed);
      if (isKey) h.onName(view.slice(n.start, n.end), p.type === "MemberExpression" ? "속성" : "객체 키", !!p.shorthand);
      else {
        const b = env.binding(n);
        if (b.free || (b.root && b.global)) h.onGlobal(n.name);
      }
    } else if (n.type === "Literal" && n.regex) h.onRegex(view.slice(n.start + 1, n.start + 1 + n.regex.pattern.length));
    else if (n.type === "ExpressionStatement" && n.directive) done.add(n.expression);
    else if (n.type === "BinaryExpression" && n.operator === "+" && !(n.parent.type === "BinaryExpression" && n.parent.operator === "+" && n.parent.left === n)) {
      const leaves = leavesOf(n);
      if (leaves.some(isStr)) {
        leaves.filter(isStr).forEach((x) => done.add(x));
        const role = classify(n, env);
        for (const v of concatViews(view, leaves, src)) if (hasSrc(v.text)) h.onString(v, role);
      }
    } else if (isStr(n) && !done.has(n)) {
      if (hasSrc(n.value)) h.onString(literalView(view, n), classify(n, env));
    } else if (n.type === "TemplateLiteral" && isRaw(n.parent)) {
      if (n.quasis.some((q) => hasSrc(q.value.raw))) h.onString(rawView(view, n, src), "raw");
    } else if (n.type === "TemplateLiteral") {
      if (n.quasis.some((q) => hasSrc(q.value.raw) || /\\u/.test(q.value.raw))) h.onString(templateView(view, n, src), classify(n, env));
    }
  }
  if (h.onComment) for (const c of parsed.comments) h.onComment(view.slice(c.start + 2, c.type === "Block" ? c.end - 2 : c.end), c.type);
  return parsed;
}
