import { Analyzer } from "../parse/analyze.js";
import { regexBody, regexLiterals } from "../parse/regex.js";
import { parseJs } from "../parse/js.js";
import { tokenize } from "../parse/html.js";
import { ejsProgram, findEjs, findMacros } from "../parse/macros.js";
import { findRefs, isLibrary, isUpdater } from "../card/externals.js";
import { hasSrc, SRC } from "./cjk.js";
import { CHAT_WORD, Registry, runsOf } from "./registry.js";
import { render } from "./render.js";
import { View } from "./view.js";

/** 문서 전체 분석: 1차로 이름 명단을 모으고, 2차로 번역 단위를 만든다 */
export function analyze(doc, opts = {}) {
  opts = { comments: false, logs: false, ...opts };
  const reg = new Registry();
  reg.bookCode = doc.fields.some((f) => /world_?book|lorebook|loadWorldInfo|TavernRegex|activewi|world_info/i.test(f.type === "js" || /<script/i.test(f.text) ? f.text : ejsProgram(f.text)));
  let remote = false;
  let book = null;
  reg.keys = [...new Set(doc.keyLists.flatMap((l) => l.before).filter((k) => typeof k === "string" && hasSrc(k)).map((k) => k.trim()))];
  reg.configs = doc.configs || [];
  reg.book = doc.fields.find((f) => f.book && f.key === "name")?.text.trim();
  for (const k of doc.keyNames || []) {
    reg.name(k, "저장된 값의 이름");
    reg.block(k, "스크립트 설정에 저장된 이름");
  }
  for (const f of doc.fields) if (f.type === "button" && buttonSafe(doc, f)) reg.buttons.set(f.text.trim(), true);
  for (const l of doc.keyLists) for (const k of l.before) if (hasSrc(k) && /[^\p{L}\p{N}\s]/u.test(k)) reg.wikeys.add(k.trim());
  const pass = (last) => {
    const notes = [...doc.notes];
    const units = [];
    const sites = [];
    const bookSites = [];
    for (const f of doc.fields) {
      const a = field(f, reg, opts, { last, remote, book });
      for (const u of a.units) units.push(Object.assign(u, { field: f }));
      for (const n of a.notes) notes.push({ ...n, field: f });
      sites.push(...a.sites);
      bookSites.push(...a.bookSites);
    }
    // 내려받은 외부 코드는 이제 눈앞에 있으니 모르는 코드가 아니다
    remote = notes.some(
      (n) =>
        (n.type === "remote" && !isLibrary(n.text) && !isUpdater(n.text) && !doc.externals?.has(n.text)) ||
        // 난독화된 코드 안에서도 이름을 찾을 수 있다 (문법만 못 읽은 코드는 낱말이 보이므로 reg.unread 로 막는다)
        (n.type === "obfuscated" && /^(스크립트|외부 스크립트|정규식|내용)$/.test(n.field?.section)),
    );
    return { notes, units, sites, bookSites };
  };
  pass(false);
  book = bookState(doc, reg, remote);
  // 같은 이름이 뒤쪽 칸에서 나올 수 있어서 명단이 다 모인 뒤 다시 만든다
  const { notes, units, sites, bookSites } = pass(true);
  if (book?.free) Object.assign(book, { sites: bookSites, slash: bookSites.some((s) => s.slash) });
  units.forEach((u, i) => {
    u.id = i;
    u.key = `${u.group || (/^(story|prompt|comment)$/.test(u.kind) ? "p" : u.kind === "key" ? "k" : "s")}\u0001${u.src}`;
  });
  const seen = new Set();
  return { reg, units, sites, remote, book, names: SRC === "en" ? [] : nameTable(doc, reg, sites, book), notes: notes.filter((n) => !(n.type === "keyregex" && reg.usedKeys.has(n.text.trim())) && !(n.type === "remote" && doc.externals?.has(n.text)) && !seen.has(n.type + n.text) && seen.add(n.type + n.text)) };
}

/**
 * 카드에 든 로어북의 이름을 바꿔도 되는지 본다.
 * 실리태번은 로어북을 이름으로 찾으므로 원본과 이름이 같으면 이미 있는 중국어 로어북이 연결된다.
 */
function bookState(doc, reg, remote) {
  const name = doc.fields.find((f) => f.book && f.key === "name")?.text;
  if (!name) return null;
  if (remote) return { name, why: "속을 볼 수 없는 스크립트가 이름으로 찾을 수 있음" };
  if (reg.bookOdd || doc.fields.some((f) => !f.book && findMacros(f.text).some((m) => /^\{\{(?!setvar|random|pick|\/\/)[^{}]*::/i.test(f.text.slice(m.a, m.b)) && f.text.slice(m.a, m.b).includes(reg.book)))) return { name, why: "카드 안의 코드가 이 이름을 어떻게 쓰는지 확실하지 않음" };
  return { name, free: true };
}

/** 새 로어북 이름. 파일 이름으로도 쓰이므로 못 쓰는 글자를 빼고, 원본과 반드시 다르게 만든다. n: 몇 번째로 고친 번역본인지 */
export function bookName(name, t, { target = "ko", n = 1, slash = false } = {}) {
  const clean = (s) => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "");
  let out = clean(t) || clean(name);
  if (out.toLowerCase() === clean(name).toLowerCase()) out += target === "en" ? " [EN]" : " [KR]";
  if (n > 1) out += ` (${n})`;
  // 슬래시 명령의 file=이름 자리에는 빈칸을 쓸 수 없다
  return slash ? out.replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^_+|[_.]+$/g, "") : out;
}

/**
 * 통일 번역할 이름표: [{ name, why, block, count, where }]
 * block 이 있으면 바꾸면 안 되는 이름이다. 월드인포와 스크립트 제목, 버튼 이름은 카드 밖에서 찾으므로 언제나 막는다.
 */
function nameTable(doc, reg, sites, book) {
  for (const f of doc.fields) {
    // 로어북 이름은 따로 바꾼다. 코드가 그 이름을 쓰지 않으면 같은 말의 변수는 막을 이유가 없다
    if (f.title && !(f.book && book?.free && !book.sites.length)) reg.block(f.text.trim(), "월드인포 이름");
    if (f.type === "button") reg.block(f.text.trim(), "스크립트 버튼 이름");
    if (f.type === "comment" && (reg.titleNames.has(f.text.trim()) || (reg.bookCode && reg.has(f.text)))) reg.block(f.text.trim(), f.section === "로어북" ? "코드가 찾는 월드인포 항목 제목" : "코드가 찾는 제목");
  }
  // "阶段_" + 이름 처럼 만든 제목이면 그 안에 든 이름도 바꿀 수 없다
  const built = doc.fields.filter((f) => f.type === "comment" && [...reg.titleParts].some((p) => f.text.includes(p))).map((f) => f.text);
  if (built.length) for (const n of reg.words().keys()) if (built.some((t) => t.includes(n))) reg.block(n, "코드가 이어 붙여 월드인포 제목을 만듦");
  const table = new Map([...reg.words()].map(([name, w]) => [name, { name, ...w, count: 0, where: new Set() }]));
  for (const s of sites) {
    const w = table.get(s.name);
    if (!w) continue;
    w.count++;
    w.where.add(s.field.label);
  }
  return [...table.values()].filter((w) => w.count);
}

const SAFE = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
/** 코드 이름으로 쓸 수 있는 꼴로 다듬는다 (띄어쓰기는 _ 로) */
export function safeName(s, why, name = "") {
  s = String(s || "").trim();
  if (name.includes(" ")) return s.replace(/[^\p{L}\p{N}_$ ]/gu, " ").replace(/\s+/g, " ").trim(); // 원래 띄어 쓰던 이름
  // 채팅에서 찾는 말은 코드 이름이 아니라 글이라서 띄어쓰기를 살린다
  if (why === CHAT_WORD) return s.replace(/[^\p{L}\p{N}_ ]/gu, "");
  return s.replace(/[\s\-·]+/g, "_").replace(/[^\p{L}\p{N}_$]/gu, "");
}

/**
 * 이름을 바꿔도 되는지 확인하고, 문제가 있는 이름은 빼면서 되풀이한다.
 * want: Map(원래 이름 -> 새 이름). force: 조각 때문에 막힌 이름 중 사용자가 바꾸기로 한 것. 돌려주는 값: { map, dropped: Map(이름 -> 이유) }
 * 바꾼 카드를 처음부터 다시 파싱해서, 옛 이름을 찾는 코드가 하나라도 남으면 그 이름은 원문으로 둔다.
 */
export function settleNames(doc, res, want, opts, force) {
  const dropped = new Map();
  const table = new Map(res.names.map((w) => [w.name, w]));
  const map = new Map();
  const used = new Map([...table.keys()].map((n) => [n, n]));
  // 영어로 바꿀 때는 원래 있던 영어 이름과 겹칠 수 있다: { 이름, Name }
  let code;
  const inCode = (t) => {
    if (!/^[\w$]+$/.test(t)) return false;
    code ??= doc.fields.filter((f) => f.type === "js" || /<script|<%/i.test(f.text)).map((f) => f.text).join("\n");
    const w = t.replaceAll("$", "\\$");
    return new RegExp(`(?:\\.|\\[\\s*["'\`])${w}(?![\\w$])|(?:^|[{,\\s"'])${w}["']?\\s*:(?!:)`).test(code);
  };
  for (const [n, t] of want) {
    const w = table.get(n);
    if (!w || !t || t === n) continue;
    if (w.block && !(w.soft && force?.has(n))) dropped.set(n, w.block);
    else if (!SAFE.test(t) && SAFE.test(n) && w.why !== CHAT_WORD) dropped.set(n, "코드 이름으로 쓸 수 없는 글자가 있음");
    else if (used.has(t)) dropped.set(n, `"${used.get(t)}"와 번역이 같음`);
    else if (inCode(t)) dropped.set(n, `"${t}"은(는) 코드에서 이미 다른 이름으로 쓰임`);
    else {
      used.set(t, n);
      map.set(n, t);
    }
  }
  for (let round = 0; round < 6 && map.size; round++) {
    const texts = renamed(doc, res.sites, map);
    const next = { ...doc, notes: [], keyNames: doc.keyNames, fields: doc.fields.map((f) => ({ ...f, text: texts.get(f) })) };
    const again = analyze(next, opts);
    const left = again.reg.words();
    const bad = new Set([...map.keys()].filter((n) => left.has(n)));
    // 새로 문법이 깨진 칸이 있으면 그 칸에서 바꾼 이름을 모두 뺀다
    const errors = (r) => new Set(r.notes.filter((n) => n.type === "parse").map((n) => n.field.id));
    const before = errors(res);
    for (const id of errors(again)) if (!before.has(id)) for (const s of res.sites) if (s.field.id === id && map.has(s.name)) bad.add(s.name);
    // 정규식이 찾던 표식이 글 어딘가에 옛 이름 그대로 남아 있으면 짝이 어긋난 것이다
    for (const lit of res.reg.regexLits) {
      const runs = res.reg.runs(lit).filter((r) => map.has(r.name));
      if (!runs.length || !/[^\p{L}\p{N}\s]/u.test(lit)) continue;
      if ([...texts.values()].some((t) => t.includes(lit))) for (const r of runs) bad.add(r.name);
    }
    if (!bad.size) return { map, dropped };
    for (const n of bad) {
      map.delete(n);
      dropped.set(n, "바꾸고 나서도 옛 이름을 찾는 코드가 남음");
    }
  }
  return { map, dropped };
}

/** 이름만 바꾼 칸별 글 */
export function renamed(doc, sites, map) {
  const by = Map.groupBy ? Map.groupBy(sites, (s) => s.field) : sites.reduce((m, s) => (m.get(s.field)?.push(s) || m.set(s.field, [s]), m), new Map());
  return new Map(doc.fields.map((f) => [f, render(f.text, by.get(f) || [], (s) => map.get(s.name))]));
}

/** 잠긴 단위가 이름표에 따라 어떻게 보이게 되는지 */
export const nameView = (src, map) => {
  let out = "";
  let at = 0;
  for (const r of runsOf(src, SRC === "ko" ? new Set(map.keys()) : null)) {
    out += src.slice(at, r.a) + (map.get(r.name) ?? r.name);
    at = r.b;
  }
  return out + src.slice(at);
};

/** 버튼 이름은 눈앞의 코드가 직접 찾을 때만 양쪽을 같이 바꾼다 */
function buttonSafe(doc, f) {
  const name = f.text.trim();
  if (!hasSrc(name)) return false;
  if (SRC === "en" && /^[a-z]+$/.test(name)) return false; // close, reset 같은 말은 코드에서 다른 뜻으로도 쓴다
  const code = [f.code];
  for (let i = 0; i < code.length && i < 50; i++)
    for (const r of findRefs(code[i], "js")) {
      const x = doc.externals?.get(r.url);
      if (x) code.push(x.field.text);
      else if (!/\/npm\/|\/\+esm/.test(r.url)) return false;
    }
  return code.some((c) => c.includes(name));
}

function field(f, reg, opts, { last, remote, book }) {
  const a = new Analyzer(f, reg, opts);
  const v = View.root(f.text);
  if (f.book && !book) return a; // 처음 훑을 때는 아직 모른다
  if (f.book && book?.free && hasSrc(f.text)) {
    a.emit(v.trim(), { kind: "title" });
    return a;
  }
  if (f.type === "regex") {
    a.regex(v.slice(...regexBody(f.text)));
    return a;
  }
  if (f.type === "button") {
    if (reg.buttons.has(f.text.trim())) a.button(v);
    else a.lock(v, "title", "코드가 찾는 버튼 이름");
    return a;
  }
  if (f.type === "wikey") {
    if (/^\/.+\/[a-z]*$/s.test(f.text.trim())) {
      if (hasSrc(f.text)) a.notes.push({ type: "keyregex", text: f.text });
    } else if (hasSrc(f.text)) a.emit(v.trim(), { kind: "key" });
    return a;
  }
  if (f.type === "comment") {
    if (!hasSrc(f.text)) return a;
    const t = f.text.trim();
    // Prompt Template 의 "[GENERATE:REGEX:식]", "@INJECT regex=식" 제목은 채팅 글을 찾는 정규식이다
    const rule = f.section === "로어북" && (/\[GENERATE:REGEX:([\s\S]+)\]/d.exec(f.text) || /@INJECT\b[\s\S]*?\bregex=(?:"([^"]*)"|'([^']*)'|(\S+))/d.exec(f.text));
    const at = rule && rule.indices.slice(1).find(Boolean);
    if (at && hasSrc(f.text.slice(...at))) {
      a.regex(v.slice(...at));
      for (const lit of regexLiterals(f.text.slice(...at))) for (const r of reg.runs(lit)) reg.name(r.name, CHAT_WORD);
      a.notes.push({ type: "chat", text: f.text.slice(...at) });
      a.emit(v.trim(), { kind: "title" }, { locked: true, why: "채팅 글을 찾는 정규식이 든 제목", lockType: "title" });
      return a;
    }
    const why = [...reg.titleParts].some((p) => t.includes(p)) ? "코드가 이어 붙여 찾는 항목" : reg.asTitle(t) || [...reg.probes].some((p) => (SRC !== "en" || p.length > 3) && t.includes(p)) ? "코드가 제목으로 찾는 항목" : last && remote && f.section === "로어북" ? "외부나 못 읽는 스크립트가 제목으로 찾을 수 있음" : "";
    if (why) a.units.push({ kind: "title", src: f.text, tokens: [], rs: 0, re: f.text.length, enc: (x) => x, locked: true, soft: why.startsWith("외부"), why, lockType: "title" });
    else {
      const ranges = [...f.text.matchAll(/\[[\w:.\-/ ]+\]|@@\w+/g)].map((m) => ({ a: m.index, b: m.index + m[0].length, kind: "lit" }));
      const s = a.shrink(v.collapse(ranges));
      if (s) a.emit(s, { kind: "title" });
    }
    return a;
  }
  return a.run();
}

/** 칸 하나의 최종 글. items 에는 번역 단위와 이름 자리(sites)를 함께 넣을 수 있다. */
export function buildField(f, items, get) {
  return render(f.text, items, get);
}

/** 번역해도 달라지면 안 되는 뼈대: 태그, 코드, 매크로 */
function skeleton(f, text) {
  const js = [];
  const code = (v) => {
    const p = parseJs(v);
    js.push(p.error ? "오류" : p.tokens.filter((t) => !/^(string|template|\+\/-)$/.test(t.type.label)).map((t) => t.value?.pattern ?? t.value ?? t.type.label).sort().join(" "));
  };
  if (f.type === "js") {
    code(View.root(text));
    return { js: js.join("\n"), tags: "", macros: [] };
  }
  const ejs = findEjs(text).map((r) => ({ ...r, kind: "ejs", raw: text.slice(r.a, r.b) }));
  if (ejs.length) {
    const p = parseJs(View.root(ejsProgram(text)));
    // 원래 읽지 못하는 코드라면 견줄 수 없다. 번역한 뒤에 읽지 못하게 되면 달라진 것으로 나온다
    js.push(p.error ? "EJS 오류" : "EJS " + p.tokens.filter((t) => !/^(string|template)$/.test(t.type.label)).map((t) => t.value?.pattern ?? t.value ?? t.type.label).join(" "));
  }
  const macros = findMacros(text).filter((r) => !ejs.some((x) => r.a >= x.a && r.b <= x.b)).map((r) => ({ ...r, kind: "macro", raw: text.slice(r.a, r.b) }));
  const v = View.root(text).collapse([...ejs, ...macros]);
  const tags = [];
  for (const k of tokenize(v.text, () => false)) {
    if (k.type === "raw" && k.name === "script") code(v.slice(k.a, k.b));
    else if ((k.type === "open" || k.type === "close") && !/^(user|char)$/.test(k.name)) tags.push(k.type[0] + k.name + k.attrs.map((x) => x.name).join());
  }
  return { js: js.join("\n"), tags: tags.sort().join("\n"), macros: [...ejs, ...macros].map((r) => r.raw).filter((m) => !/^\{\{(user|char)\}\}$/i.test(m)) };
}

const SHOWN = /^<%|^\{\{\s*(?:random|pick|(?:set|add)\w*var|\/\/)|[('"`]/i; // 안에 글이 들어 있을 수 있는 매크로
/** 번역 전후의 뼈대를 견준다. 달라진 것이 있으면 이유를 돌려준다. base 는 이름만 바꾼 글. */
export function verifyField(f, out, base = f.text) {
  if (out === base) return null;
  const a = skeleton(f, base);
  const b = skeleton(f, out);
  if (a.js !== b.js) return "스크립트 문법";
  if (a.tags !== b.tags) return "HTML 태그";
  const rest = [...b.macros];
  for (const m of a.macros) {
    const i = rest.indexOf(m);
    if (i >= 0) rest.splice(i, 1);
    else if (!hasSrc(m) || (SRC === "en" && !SHOWN.test(m))) return "매크로";
  }
  if (a.macros.length !== b.macros.length) return "매크로";
  if (f.type === "vars") {
    if (/^\s*[{[]/.test(base)) {
      const ok = (s) => {
        try {
          return !!JSON.parse(s);
        } catch {
          return false;
        }
      };
      if (ok(base) && !ok(out)) return "변수 JSON";
    } else {
      const keys = (s) => [...s.matchAll(/^\s*(?:-\s+)*["']?([^\s:#"'][^:#"'\n]*?)["']?\s*:(?=\s|$)/gm)].map((m) => m[1]).join("\n");
      if (keys(base) !== keys(out)) return "변수 이름";
    }
  }
  return null;
}
