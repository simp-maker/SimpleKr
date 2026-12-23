import { CHARS, hasSrc, isSrcChar, isText, perSource, SRC, WORD } from "../core/cjk.js";
import { judge } from "../core/english.js";
import { Builder, FILL, View } from "../core/view.js";
import { cssStrings } from "./css.js";
import { ENTITY, entity, INLINE, KNOWN, tokenize } from "./html.js";
import { parseJs, walkJs } from "./js.js";
import { tokenizer } from "acorn";
import { BOOK, CHAT_WORD, isSentence, runsOf } from "../core/registry.js";
import { ejsProgram, findEjs, findMacros, isNameMacro, macroNames } from "./macros.js";
import { regexLiterals, registerRegex } from "./regex.js";

const ATTR_SHOW = new Set(["title", "placeholder", "alt", "aria-label", "label", "data-tooltip", "data-tip", "data-title", "data-original-title"]);
const DATA_FIELD = /UpdateVariable|stat_data|JSON ?Patch|_\.(set|add|assign|insert|remove)\(|getvar|setvar|initvar|变量(?:更新|列表|输出)|變量更新|변수 ?(?:업데이트|목록|출력)|\$\{[^{}\n]*\||<%/i;
// Vue 화면 틀. {{ 식 }} 과 :title="식", @click="문장", v-if="식" 안은 글이 아니라 코드다
const VUE = /\b(?:createApp|defineComponent|Vue)\b|\sv-(?:if|else-if|for|show|model|html|text|on|bind|slot)\b|\s@(?:click|input|change)\b/;
const CODE_ATTR = /^(?::|@|v-(?!slot|else$|cloak|pre|once)|x-(?:data|init|show|bind|on|text|html|model|if|for|effect)\b)/;
const CLOSER = perSource(() => new RegExp(`</([${WORD}:.\\-]+)`, "g"));
const BARE_KEY = perSource(() => new RegExp(`^[${WORD}]*[${CHARS}][${WORD}]*(?=\\s*:)`));
const LIT = /https?:\/\/[^\s"'`<>()\]，。]+|`[^`\s]{1,120}`/g; // 번역기가 건드리지 못하게 접어 둘 주소와 코드 낱말

const WHY = {
  key: "코드가 이름으로 쓰는 말",
  path: "변수 경로",
  compare: "코드가 비교에 쓰는 말",
  selector: "화면 요소를 찾는 이름",
  attr: "HTML 속성 값",
  enum: "정해진 값 목록",
  slash: "슬래시 명령",
  json: "문자열로 된 JSON",
  id: "식별자",
  import: "불러오기 경로",
  tagged: "특수 문자열",
  probe: "코드가 일부만 찾는 말",
  domtext: "화면 글자와 비교하는 말",
  title: "월드인포, 카드, 스크립트의 제목",
  chat: CHAT_WORD,
  regex: "정규식",
};

const NONWORD = perSource(() => new RegExp(`[^${WORD}\\s]`));
/** 띄어 쓰는 언어에서, 낱말이 문장 속이 아니라 홀로 서 있는가: "상의|하의", "평가?: string" */
const alone = (t, r) => SRC === "zh" || (!/[\p{L}\p{N}]\s+$/u.test(t.slice(0, r.a)) && !/^\s+[\p{L}\p{N}]/u.test(t.slice(r.b)));

/** 여는 괄호 다음 자리에서 짝이 맞는 닫는 괄호의 다음 자리. 따옴표 안은 건너뛴다. 못 찾으면 -1 */
function closeParen(t, i) {
  for (let depth = 1, q = ""; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === "\\") i++;
      else if (ch === q) q = "";
    } else if (/["'`]/.test(ch)) q = ch;
    else if (ch === "\n" && depth === 1 && t[i + 1] === "\n") return -1;
    else if (/[([{]/.test(ch)) depth++;
    else if (/[)\]}]/.test(ch) && !--depth) return i + 1;
  }
  return -1;
}

/**
 * 한 칸(field)의 글을 파싱해서 번역 단위(unit)를 만든다.
 * 같은 카드의 모든 칸을 먼저 한 번 훑어 Registry를 채운 뒤, 다시 훑으면서 잠글 것을 정한다.
 */
export class Analyzer {
  constructor(field, reg, opts) {
    this.field = field;
    this.src = field.text;
    this.reg = reg;
    this.opts = opts;
    this.units = [];
    this.bookSites = []; // 코드가 로어북을 이름으로 찾는 자리
    this.sites = []; // 코드 이름이 쓰인 자리. 통일 번역할 때 한꺼번에 바꾼다
    this.notes = [];
    this.vue = VUE.test(this.src);
    this.data = field.data ?? DATA_FIELD.test(this.src);
  }

  run() {
    const v = /^(js|css|json|lock)$/.test(this.field.type) ? View.root(this.src) : this.ejsAll(View.root(this.src));
    const { kind, type } = this.field;
    if (type === "js") this.js(v, {});
    else if (type === "css") this.css(v, {});
    else if (type === "vars") this.vars(v);
    else if (type === "json") this.json(v, {});
    else if (type === "lock" && this.field.quiet) this.emit(v.trim(), { kind: "ui" }, { locked: true, why: this.field.why, lockType: "outer" });
    else if (type === "lock") this.lock(v, this.field.title ? "title" : "outer", this.field.why || "다른 곳에서 이름으로 찾는 값");
    else this.text(v, { kind });
    if (this.ejsDone) this.units.sort((a, b) => a.rs - b.rs || b.re - a.re);
    return this;
  }

  /**
   * Prompt Template 확장: 첫머리의 @@꾸밈말을 떼어 내고, 칸 전체의 <% … %> 를 한 프로그램으로 분석한다.
   * 조건문이 여러 토막에 걸쳐 있어도 변수의 쓰임을 끝까지 따라갈 수 있다.
   */
  ejsAll(v) {
    let from = 0;
    for (let m; (m = /^@@(\w+)[^\n]*(\n|$)/.exec(v.text.slice(from))); from += m[0].length) {
      const line = v.slice(from, from + m[0].trimEnd().length);
      if (m[1] === "if") this.js(line.slice(4), { ejs: true });
      else if (hasSrc(line.text)) this.lock(line, "outer", "Prompt Template 설정 줄");
      if (!m[2]) return v.slice(v.length);
    }
    v = v.slice(from);
    if (!v.text.includes("<%")) return v;
    let p = new View(ejsProgram(v.text), v.s, v.e, v.enc, v.atoms, v.off);
    if (parseJs(p).error) p = p.collapse(findMacros(p.text).map((r) => ({ ...r, kind: "macro" })));
    if (parseJs(p).error) return v; // 읽지 못하면 태그마다 따로 본다
    this.ejsDone = true;
    for (const r of findMacros(v.text)) if (hasSrc(v.text.slice(r.a, r.b)) && findEjs(v.text).some((x) => r.a > x.a && r.b < x.b)) this.macroNames(v.slice(r.a, r.b));
    if (hasSrc(p.text)) this.js(p.withEnc((x) => x.replaceAll("%>", "%\\>")), { ejs: true });
    return v;
  }

  /** 틀 안에 적힌 JS 식. 괄호로 감싸야 { a: 1 } 도 객체로 읽힌다. 식이 아니면 null */
  expr(view) {
    if (!view.text.trim()) return null;
    const bd = new Builder();
    bd.push(view, 0, 1, "(");
    for (let i = 0; i < view.length; i++) bd.push(view, i, i + 1, view.text[i]);
    bd.push(view, view.length - 1, view.length, ")");
    const v = bd.done((x) => view.enc(x.replaceAll("}}", "}\\}")));
    return parseJs(v).error ? null : v;
  }

  /** Vue나 Alpine의 코드 속성. 읽었으면 true */
  codeAttr(name, v, c) {
    if (!CODE_ATTR.test(name)) return false;
    let code = v;
    if (/^(v|x)-for\b/.test(name)) {
      const m = /^([\s\S]*?)\s(?:in|of)\s/.exec(v.text);
      if (!m) return false;
      this.reg.block(m[1], "화면 틀 안의 변수 이름");
      code = v.slice(m[0].length);
    }
    const parsed = this.expr(code) || (/^(@|v-on|x-(on|init|data|effect))/.test(name) && !parseJs(code).error ? code : null);
    if (!parsed) return false;
    this.js(parsed, { ...c, js: true, kind: "ui", cls: /^(:|v-bind:|x-bind:)(class|id|for|ref|is)$/.test(name) });
    return true;
  }

  /** 매크로 안의 변수 이름. 모르는 매크로면 false */
  macroNames(view) {
    const args = macroNames(view.text);
    if (!args) this.reg.block(view.text, "모르는 매크로에서 쓰임");
    for (const [a, b] of args || []) {
      const v = view.slice(a, b);
      this.reg.path(v.text.trim(), "매크로 변수");
      this.site(v);
    }
  }

  raw(view, a = 0, b = view.length) {
    return b > a ? this.src.slice(view.s[a], view.e[b - 1]) : "";
  }

  /** view 안의 중국어 낱말마다 "이름 자리"를 기록한다 */
  site(view, { shorthand = false } = {}) {
    if (SRC === "en") return; // 영어 이름은 바꾸지 않는다
    for (const r of this.reg.runs(view.text)) {
      const glued = (i) => view.text[i] === FILL && /^(expr|macro|ejs|group)$/.test(view.atom(i)?.kind);
      if ((r.a > 0 ? glued(r.a - 1) : view.openStart) || (r.b < view.length ? glued(r.b) : view.openEnd)) this.reg.fragments.add(r.name);
      const u = { name: r.name, src: r.name, tokens: [], rs: view.s[r.a], re: view.e[r.b - 1], enc: view.enc, field: this.field };
      if (shorthand) u.wrap = (s) => `${s}: ${r.name}`;
      this.sites.push(u);
    }
  }

  // ── 글 (일반 글, 마크다운, HTML이 섞인 글 모두) ──
  text(view, c) {
    view = this.mvu(this.macros(view, c), c);
    const code = [];
    for (const m of view.text.matchAll(/(^|\n)[ \t]*(`{3,}|~{3,})[ \t]*([\w-]*)[^\n]*\n([\s\S]*?)(?:\n[ \t]*\2|$)/g)) {
      const start = m.index + m[0].indexOf("\n", m[1].length) + 1;
      code.push({ a: m.index + m[1].length, ia: start, b: m.index + m[0].length, ib: start + m[4].length, lang: m[3].toLowerCase() });
    }
    let at = 0;
    for (const f of code) {
      this.flow(view.slice(at, f.a), c);
      const inner = view.slice(f.ia, f.ib);
      if (/^(js|javascript|mjs)$/.test(f.lang)) this.js(inner, c);
      else if (f.lang === "css") this.css(inner, c);
      else if (SRC === "en" && f.lang === "json") this.json(inner, c);
      else if (SRC === "en" && /^(jsx?|tsx?|typescript|py|python|sh|bash|lua|c|cpp|java|sql)$/.test(f.lang));
      else this.flow(inner, { ...c, kind: /<(html|body|div|script|style|head)\b/i.test(inner.text) ? "ui" : c.kind });
      at = f.b;
    }
    this.flow(view.slice(at), c);
  }

  /**
   * 글 속에 든 MVU 변수 자료를 따로 분석한다: <initvar> 초기값, <JSONPatch>, _.set('경로', 옛 값, 새 값);
   * 인사말마다 초기값을 다르게 주거나, AI에게 출력 형식을 보여 줄 때 쓴다.
   */
  mvu(view, c) {
    if (!hasSrc(view.text)) return view;
    const t = view.text;
    const ranges = [];
    // 진짜 코드 안의 <initvar> 글자나 _.set() 호출은 코드로 읽어야 한다
    const real = [...t.matchAll(/<script\b[\s\S]*?<\/script\s*>|```(?:js|javascript|mjs|ts)\b[\s\S]*?(?:```|$)/gi)].map((m) => ({ a: m.index, b: m.index + m[0].length }));
    const inside = (list, i) => list.some((r) => i >= r.a && i < r.b);
    for (const m of t.matchAll(/(?<!`)<\s*(initvar|json_?patch)\b[^<>]*>(\s*```[^\n]*\n)?([\s\S]*?)<\/\s*\1\s*>/gi)) {
      const a = m.index + m[0].indexOf(">") + 1 + (m[2]?.length || 0);
      const inner = view.slice(a, a + m[3].length);
      if (!hasSrc(m[3]) || inside(real, m.index)) continue;
      if (/^i/i.test(m[1])) this.vars(inner);
      else if (/^\s*[[{]/.test(m[3])) this.json(inner, { patch: true });
      else continue;
      ranges.push({ a, b: a + m[3].length, kind: "tag", as: "\n" });
    }
    for (const m of t.matchAll(/(?<![\w$.=(,:?!&|+{[])_\.(?:set|insert|assign|remove|unset|delete|add|move)\(/g)) {
      if (inside(ranges, m.index) || inside(real, m.index)) continue;
      const end = closeParen(t, m.index + m[0].length);
      if (end < 0) continue;
      const b = end + (t[end] === ";" ? 1 : 0);
      const cmd = view.slice(m.index, b);
      if (hasSrc(cmd.text) && parseJs(cmd).error) continue;
      if (hasSrc(cmd.text)) this.js(cmd, { ...c, mvu: true });
      const note = /^[ \t]*\/\/+[ \t]*/.exec(t.slice(b))?.[0].length || 0; // 뒤에 붙은 이유 설명은 글이다
      ranges.push({ a: m.index, b: b + note, kind: "tag", as: "\n" });
    }
    return view.collapse(ranges);
  }

  /** 매크로와 EJS를 한 덩어리로 접는다. 안에 번역할 글이 있으면 따로 분석한다. */
  macros(view, c) {
    const ranges = [];
    for (const r of findEjs(view.text)) {
      const raw = this.raw(view, r.a, r.b);
      ranges.push({ ...r, kind: "ejs", raw });
      if (!this.ejsDone) this.ejs(view.slice(r.a, r.b), raw);
    }
    const inEjs = (r) => ranges.some((x) => r.a >= x.a && r.b <= x.b);
    for (const m of view.text.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      const r = { a: m.index, b: m.index + m[0].length, kind: "macro", hint: m[0] };
      if (inEjs(r) || isNameMacro(m[0]) || /::/.test(m[1]) || !(this.vue || /[()'"`?|&[]/.test(m[1])) || (macroNames(m[0]) && !/[('"`]/.test(m[1]))) continue;
      const code = this.expr(view.slice(r.a + 2, r.b - 2));
      if (!code) continue;
      if (hasSrc(m[1])) this.js(code, { ...c, js: true });
      ranges.push(r);
    }
    for (const r of findMacros(view.text)) {
      if (inEjs(r)) continue;
      const raw = this.raw(view, r.a, r.b);
      ranges.push({ ...r, kind: "macro" });
      if (!hasSrc(raw)) continue;
      const t = view.text.slice(r.a, r.b);
      this.macroNames(view.slice(r.a, r.b));
      const m = /^\{\{\s*(random|pick|setvar|addvar|setglobalvar|addglobalvar)\s*(::?)/i.exec(t);
      if (!m) continue;
      const isSet = /var$/i.test(m[1]);
      const sep = m[2] === "::" ? "::" : isSet ? "::" : ",";
      let from = r.a + m[0].length;
      const end = r.b - 2;
      const cut = [];
      let depth = 0;
      for (let i = from; i < end; i++) {
        if (view.text.startsWith("{{", i)) depth++, i++;
        else if (view.text.startsWith("}}", i)) depth--, i++;
        else if (!depth && view.text.startsWith(sep, i)) {
          if (isSet && cut.length) break;
          cut.push([from, i]);
          i += sep.length - 1;
          from = i + 1;
        }
      }
      cut.push([from, end]);
      for (const [a, b] of isSet ? cut.slice(1) : cut) if (!(SRC === "en" && isSet && /^\s*[\w-]*\s*$/.test(view.text.slice(a, b)))) this.text(view.slice(a, b), c);
    }
    if (this.field.replace) for (const m of view.text.matchAll(/\$(?:\d{1,2}|&|<[^<>\s]+>)/g)) ranges.push({ a: m.index, b: m.index + m[0].length, kind: "group" });
    return view.collapse(ranges);
  }

  /** <% … %> 안의 중국어는 변수 경로나 비교용 값이라 전부 이름으로 올린다 */
  ejs(view, raw) {
    if (!hasSrc(raw)) return;
    const from = /^<%[-=_#]?/.exec(raw)[0].length;
    if (raw[2] === "#") return;
    const end = view.length - (/[-_]%>$/.test(raw) ? 3 : 2);
    const code = view.slice(from, end);
    const toks = [];
    try {
      for (const t of tokenizer(code.text, { ecmaVersion: "latest" })) toks.push(t);
    } catch {
      this.reg.block(raw, "읽지 못한 EJS 코드");
    }
    toks.forEach((t, i) => {
      const inner = t.type.label === "string" ? code.slice(t.start + 1, t.end - 1) : code.slice(t.start, t.end);
      if (!hasSrc(inner.text)) return;
      const prev = toks[i - 1]?.type.label;
      const next = toks[i + 1]?.type.label;
      if (t.type.label === "string" || t.type.label === "template") {
        const call = prev === "(" ? toks[i - 2]?.value : prev === "," ? toks.slice(0, i).findLast((x, k) => toks[k + 1]?.type.label === "(" && x.type.label === "name")?.value : "";
        this.reg.path(inner.text, "EJS 템플릿");
        if (/^(getwi|getWorldInfo\w*|activewi|activateWorldInfo\w*|getchar|getChara|getpreset|define)$/.test(call)) {
          if (next !== ")" && next !== ",") this.titlePart(inner);
          return;
        }
        if (/^(includes|indexOf|startsWith|endsWith|match|test|search|replace|split)$/.test(call)) return this.probe(inner);
        if (prev === "+/-") inner.openStart = true;
        if (next === "+/-") inner.openEnd = true;
        this.site(inner);
      } else if (t.type.label === "regexp") this.reg.block(inner.text, "EJS 안의 정규식");
      else if (/^(\.|\?\.)$/.test(prev) || (next === ":" && /^[{,]$/.test(prev))) {
        this.reg.name(inner.text, "EJS 템플릿");
        this.site(inner);
      } else this.reg.block(inner.text, "EJS 안의 변수 이름");
    });
  }

  /**
   * 주입하는 글이 카드에 든 로어북 키워드를 켜려는 것인가. 맞으면 그 키워드의 원문을 저장할 때 남긴다.
   * "白娅阶段" + "一" 처럼 나눠 만들 수 있으므로 조각이 키워드에 들어 있는지도 본다.
   */
  trigger(view) {
    const t = view.text.trim();
    const chunks = t.split(FILL).map((x) => x.trim()).filter(hasSrc);
    let hit = false;
    for (const k of this.reg.keys) {
      const re = /^\/(.+)\/[a-z]*$/s.exec(k);
      const on = re
        ? regexLiterals(re[1]).some((l) => l.length > 1 && chunks.some((c) => l.includes(c) || (c.includes(l) && !isSentence(t))))
        : chunks.every((c) => k.includes(c)) || (!isSentence(t) && chunks.some((c) => c.includes(k) && c.length < k.length * 2));
      if (on) this.reg.usedKeys.add(k);
      hit ||= on;
    }
    return hit;
  }

  /** 이어 붙여 만드는 월드인포 제목의 조각 */
  titlePart(view) {
    for (const p of view.text.split(FILL)) if (hasSrc(p)) this.reg.titleParts.add(p.trim());
  }

  /** 일부만 찾는 말: 이 말이 든 이름은 바꾸지 않는다 */
  probe(view) {
    this.reg.probes.add(view.text.trim());
    for (const r of this.reg.runs(view.text)) this.reg.fragments.add(r.name);
  }

  flow(view, c) {
    if (!view.length) return;
    const t = view.text;
    const closers = new Set([...t.matchAll(CLOSER())].map((m) => m[1]));
    for (const x of closers) if (/[^\x00-\x7f]/.test(x)) this.reg.tags.add(x);
    const toks = t.includes("<") ? tokenize(t, (n) => this.reg.tags.has(n)) : [];
    const html = toks.some((k) => (k.type === "open" || k.type === "close") && KNOWN.has(k.name)) || !!c.html;
    const ranges = [];
    const optionText = [];
    for (let i = 0; i < toks.length; i++) {
      const k = toks[i];
      if (k.type === "text") continue;
      const r = { a: k.a, b: k.b, kind: "tag", as: "\n" };
      if (k.type === "comment") {
        if (!html) continue;
        if (this.opts.comments && k.ib > k.ia) this.flow(view.slice(k.ia, k.ib), { ...c, kind: "comment", html: false });
      } else if (k.type === "raw") {
        const inner = view.slice(k.a, k.b);
        if (k.name === "style") this.css(inner, c);
        else if (k.name === "script") {
          const type = k.tag.attrs.find((x) => x.name === "type" && x.va >= 0);
          const from = k.tag.attrs.find((x) => x.name === "src" && x.va >= 0);
          // http 주소가 없는 파일 이름은 카드 안에 들어 있지 않으니 실제로는 불러오지 못한다
          const url = from ? this.raw(view, from.va, from.vb) : "";
          if (url) this.notes.push({ type: /^(https?:)?\/\//i.test(url) ? "remote" : "missing", text: url });
          this.script(inner, type ? t.slice(type.va, type.vb) : "", c);
        }
        else {
          this.flow(inner.withEnc((x) => x.replaceAll("<", "&lt;")), { ...c, kind: "ui" });
        }
      } else if (k.type === "open" || k.type === "close") {
        const lone = !KNOWN.has(k.name) && !k.self && !closers.has(t.slice(k.a + 1, k.a + 1 + k.name.length)) && k.type === "open";
        if (INLINE.has(k.name) || lone || isNameMacro(t.slice(k.a, k.b))) Object.assign(r, { as: undefined, kind: k.type, name: k.name });
        if (hasSrc(k.name)) {
          this.reg.tags.add(k.name);
          const at = k.a + (k.type === "close" ? 2 : 1);
          const v = view.slice(at, at + k.name.length);
          this.reg.mark(v.text, "태그 이름");
          this.site(v);
        }
        this.attrs(view, k, c, html);
        // <span class="material-icons">settings</span> 의 글자는 아이콘 이름이다
        if (SRC === "en" && k.type === "open" && toks[i + 1]?.type === "text" && k.attrs.some((x) => x.name === "class" && /material-(icons|symbols)/.test(t.slice(x.va, x.vb)))) ranges.push({ a: k.b, b: toks[i + 1].b, kind: "tag", as: "\n" });
        if (k.name === "option" && k.type === "open" && !k.attrs.some((x) => x.name === "value")) optionText.push(view.s[k.b] ?? -1);
      }
      ranges.push(r);
    }
    if (html) for (const m of t.matchAll(ENTITY)) ranges.push({ a: m.index, b: m.index + m[0].length, kind: "entity" });
    if (c.js) for (const m of t.matchAll(/%[sdif]\b|\{\d+\}/g)) ranges.push({ a: m.index, b: m.index + m[0].length, kind: "format" });
    let v = view.collapse(ranges);
    if (html) v = v.withEnc((x) => x.replace(/<(?=[a-z/!])(?!\/?(?:user|char|bot)>)/gi, "&lt;"));
    let a = 0;
    for (let i = 0; i <= v.length; i++) {
      if (i < v.length && !/[\n\r]/.test(v.text[i])) continue;
      if (i > a && hasSrc(v.text.slice(a, i))) this.line(v.slice(a, i), c, optionText);
      a = i + 1;
    }
  }

  attrs(view, tag, c, html) {
    for (const at of tag.attrs) {
      if (hasSrc(at.name)) this.reg.block(at.name, "HTML 속성 이름");
      if (at.va < 0 || at.vb <= at.va) continue;
      const text = view.text.slice(at.va, at.vb);
      const isJs = /^on[a-z]+$/.test(at.name);
      if (!hasSrc(text) && !(isJs && text.includes("&"))) continue;
      let v = view.slice(at.va, at.vb);
      if (/&/.test(text)) v = this.decodeEntities(v);
      const q = at.q === "'" ? "&#39;" : "&quot;";
      const enc = (x) => x.replace(/&(?![#\w]+;)/g, "&amp;").replaceAll(at.q || '"', q);
      const btn = at.name === "value" && tag.name === "input" && tag.attrs.some((x) => x.name === "type" && /^(button|submit|reset)$/i.test(view.text.slice(x.va, x.vb)));
      if (isJs && at.q) this.js(v.withEnc(enc), c);
      else if (at.q && this.codeAttr(at.name, v.withEnc(enc), c)) continue;
      else if (html && at.q && (btn || (ATTR_SHOW.has(at.name) && !this.reg.has(text)))) this.line(v.withEnc(enc), { ...c, kind: "ui" });
      else if (at.name === "class" || at.name === "id" || at.name === "for") this.reg.selector(text);
      else if (at.name === "style" || at.name === "content") continue;
      else if (/^(href|src|action|xlink:href)$/.test(at.name)) this.lock(v, "id", "주소");
      else this.lock(v, "attr", `HTML 속성 ${at.name}`);
    }
  }

  decodeEntities(view) {
    const bd = new Builder();
    let i = 0;
    for (const m of view.text.matchAll(ENTITY)) {
      const ch = entity(m);
      if (ch === null) continue;
      while (i < m.index) bd.push(view, i, i + 1, view.text[i++]);
      bd.push(view, i, i + m[0].length, ch);
      i += m[0].length;
    }
    while (i < view.length) bd.push(view, i, i + 1, view.text[i++]);
    return bd.done(view.enc);
  }

  script(view, type, c) {
    if (/importmap/i.test(type)) return;
    if (/json/i.test(type)) this.json(view, c);
    else if (/template|html/i.test(type)) this.text(view, { ...c, kind: "ui" });
    else this.js(view, c);
  }

  // ── 한 줄 ──
  line(view, c, optionText) {
    view = this.protect(view, c);
    const cuts = [0];
    for (let i = 1; i < view.length; i++) {
      // 갈래가 바뀌는 곳(else, case)에서는 문장이 이어지지 않는다
      if (view.text[i] === FILL && view.atom(i)?.kind === "ejs" && /^<%_?[^=#-][\s\S]*\b(else|case|default|break)\b/.test(this.raw(view, i, i + 1))) cuts.push(i);
      if (view.text[i] !== FILL || view.atom(i)?.kind !== "open") continue;
      let j = i - 1;
      while (j >= 0 && /\s/.test(view.text[j])) j--;
      if (j >= 0 && view.atom(j)?.kind === "close") cuts.push(i);
    }
    cuts.push(view.length);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const seg = this.shrink(view.slice(cuts[i], cuts[i + 1]));
      if (!seg || !isText(seg.text, c.js || c.html || this.field.kind === "ui")) {
        if (seg && SRC === "zh" && hasSrc(seg.text)) this.notes.push({ type: "japanese", text: seg.text.slice(0, 60) });
        continue;
      }
      if (this.reg.domText.has(seg.text.trim())) {
        this.lock(seg, "key", WHY.domtext);
        continue;
      }
      if (optionText?.length && this.reg.has(seg.text) && optionText.some((p) => p >= 0 && p <= seg.s[0] && !/</.test(this.src.slice(p, seg.s[0])))) {
        this.lock(seg, "key", "선택지 값으로 쓰는 말");
        continue;
      }
      this.emit(seg, c);
    }
  }

  /** 문장 바깥의 태그, 목록 기호, 빈칸을 떼어 낸다. 짝이 안쪽에 있는 태그는 남긴다. */
  shrink(view) {
    let a = 0;
    let b = view.length;
    const lead = /^(?:\s+|[-*+>•·]\s+|#{1,6}\s+|\d{1,3}[.)]\s+)/;
    const pair = this.pairs(view);
    const content = (i) => {
      const k = view.atom(i)?.kind;
      return k === "expr" || k === "macro" || k === "group" || k === "ejs" || k === "format" || k === "lit" || isNameMacro(this.raw(view, i, i + 1));
    };
    for (let go = true; go && a < b; ) {
      go = false;
      const m = lead.exec(view.text.slice(a, b));
      if (m) {
        a += m[0].length;
        go = true;
      } else if (/\s/.test(view.text[b - 1])) {
        b--;
        go = true;
      } else if (view.text[a] === FILL && !content(a) && !(pair.has(a) && pair.get(a) < b - 1)) {
        a++;
        go = true;
      } else if (view.text[b - 1] === FILL && !content(b - 1) && !(pair.has(b - 1) && pair.get(b - 1) >= a)) {
        b--;
        go = true;
      } else if (view.text[a] === FILL && view.atom(a)?.kind === "ejs" && !/=/.test(this.raw(view, a, a + 1).slice(2, 3))) {
        a++;
        go = true;
      }
    }
    // 짝을 이룬 태그가 통째로 감싸고 있으면 벗긴다
    while (a < b - 1 && pair.get(a) === b - 1) a++, b--;
    if (a >= b) return null;
    // 끝쪽 덩어리 뒤에 중국어도 영어도 없으면 거기서 자른다
    const body = view.text.slice(a, b);
    if (!hasSrc(body)) return null;
    let last = b;
    while (last > a && !isSrcChar(view.text[last - 1])) last--;
    const tail = view.text.slice(last, b);
    const at = tail.search(FILL);
    if (at >= 0 && !/\p{L}/u.test(tail.replaceAll(FILL, "")) && !this.nameAt(view, last + at, b, SRC !== "zh" && /^(expr|macro|lit)$/)) {
      const cut = last + at;
      if (![...pair].some(([o, cl]) => o >= a && o < cut && cl >= cut)) b = cut;
    }
    let first = a;
    while (first < b && !isSrcChar(view.text[first])) first++;
    const head = view.text.slice(a, first);
    const hat = head.lastIndexOf(FILL);
    if (hat >= 0 && !/\p{L}/u.test(head.replaceAll(FILL, "")) && !this.nameAt(view, a, a + hat + 1)) {
      const cut = a + hat + 1;
      if (![...pair].some(([o, cl]) => o < cut && cl >= cut && cl < b)) a = cut;
    }
    return view.slice(a, b).trim();
  }
  /** 문장의 일부인 자리(이름, 식)가 있는가. 떼어 내면 "…와 {{user}}." 의 어순을 바로잡을 수 없다 */
  nameAt(view, a, b, kinds = SRC === "zh" ? /^expr$/ : /^(expr|macro)$/) {
    for (let i = a; i < b; i++) if (view.text[i] === FILL && (isNameMacro(this.raw(view, i, i + 1)) || (kinds && kinds.test(view.atom(i)?.kind)))) return true;
    return false;
  }
  pairs(view) {
    const out = new Map();
    const stack = [];
    for (let i = 0; i < view.length; i++) {
      if (view.text[i] !== FILL) continue;
      const at = view.atom(i);
      if (at?.kind === "open") stack.push([i, at.name]);
      else if (at?.kind === "close") {
        const k = stack.findLastIndex((x) => x[1] === at.name);
        if (k >= 0) {
          out.set(stack[k][0], i).set(i, stack[k][0]);
          stack.length = k;
        }
      }
    }
    return out;
  }

  /** 글 속에 섞인 변수 경로, 정규식이 찾는 표식을 덩어리로 접어 보호한다 */
  protect(view, c = {}) {
    const t = view.text;
    const r = [];
    const add = (a, b) => {
      if (b <= a || r.some((x) => a < x.b && b > x.a)) return;
      r.push({ a, b, kind: "lit" });
      this.site(view.slice(a, b));
    };
    for (const lit of this.reg.regexLits) {
      if (lit.length > 60) continue;
      const bare = !NONWORD().test(lit);
      for (let i = t.indexOf(lit); i !== -1; i = t.indexOf(lit, i + lit.length)) {
        const ends = i + lit.length;
        // 영어에서는 "s: " 같은 조각이 낱말 끝에 걸릴 수 있다
        if (SRC === "en" && ((/^\w/.test(lit) && /\w/.test(t[i - 1] || "")) || (/\w$/.test(lit) && /\w/.test(t[ends] || "")))) continue;
        if (!bare || (/^\s*[:：】\]」>|]/.test(t.slice(ends, ends + 4)) && /(^|[\s【[「<|])$/.test(t.slice(0, i)))) add(i, ends);
      }
    }
    for (const m of t.matchAll(/`([^`\n]{1,120})`/g)) if (hasSrc(m[1]) && (this.reg.has(m[1]) || this.reg.isPath(m[1]))) add(m.index + 1, m.index + 1 + m[1].length);
    if (SRC !== "zh") for (const m of t.matchAll(LIT)) add(m.index, m.index + m[0].length);
    if (this.data) {
      for (const m of t.matchAll(/(['"])([^'"\n]{1,120})\1/g)) if (hasSrc(m[2]) && (this.reg.has(m[2]) || this.reg.isPath(m[2]))) add(m.index + 1, m.index + 1 + m[2].length);
      const named = [...this.reg.phrases].sort((x, y) => y.length - x.length).map((p) => p.replace(/[$]/g, "\\$&") + "|").join("");
      const seg = `(?:\\$?\\{[^{}\\n]*\\}|${named}[${WORD}]+)`;
      for (const m of t.matchAll(new RegExp(`/?${seg}(?:[./]${seg}|\\[['"]?${seg}['"]?\\])+`, "g")))
        if (hasSrc(m[0]) && this.reg.isPath(m[0]) && (/[.[]/.test(m[0]) || m[0][0] === "/")) {
          add(m.index, m.index + m[0].length);
          // 着装.${上装|下装} 의 갈래도 변수 이름이다
          for (const x of m[0].matchAll(/\{([^{}]*\|[^{}]*)\}/g)) for (const n of x[1].split("|")) if (this.reg.runs(n).length === 1 && n.trim().length <= 12) this.reg.name(n, WHY.path);
        }
      const k = new RegExp(`^(\\s*(?:-\\s+)?["']?)([${WORD}][${WORD} ]*?)["']?\\s*[:：]`).exec(t);
      if (k && this.reg.has(k[2])) add(k[1].length, k[1].length + k[2].length);
      // "上装|下装", "自我评价?: string" 처럼 홀로 선 이름
      // 한 글자 이름은 "발신자 is 我 or" 처럼 글자 앞뒤가 빈칸이나 영문 기호일 때만
      const edge = (ch) => !ch || /[\s|:/(),.'"[\]]/.test(ch);
      const single = (x) => /[a-z]/i.test(t) && edge(t[x.a - 1]) && edge(t[x.b]);
      if ((!c.js && this.field.kind !== "ui") || c.prose) for (const x of this.reg.runs(t)) if ((x.name.length > 1 || single(x)) && this.reg.has(x.name) && alone(t, x)) add(x.a, x.b);
    }
    return view.collapse(r);
  }

  // ── 번역 단위 만들기 ──
  emit(view, c, extra = {}) {
    const tokens = [];
    let src = "";
    let n = 0;
    for (let i = 0; i < view.length; i++) {
      if (view.text[i] !== FILL) {
        src += view.text[i];
        continue;
      }
      const raw = this.src.slice(view.s[i], view.e[i]);
      const name = isNameMacro(raw);
      const tok = name ? raw : `⟦${++n}⟧`;
      const hint = (view.atom(i)?.hint ?? raw).replace(/\s+/g, " ");
      tokens.push({ tok, name, rs: view.s[i], re: view.e[i], hint: hint.length > 48 ? hint.slice(0, 45) + "…" : hint });
      src += tok;
    }
    if (!hasSrc(src.replace(/⟦\d+⟧|\{\{\w+\}\}|<(?:user|char|bot)>/gi, ""))) return null;
    const u = { kind: c.kind || "ui", src, tokens, rs: view.s[0], re: view.e[view.length - 1], enc: view.enc, locked: false, ...extra };
    this.units.push(u);
    return u;
  }

  lock(view, type, why) {
    const text = view.text;
    if (!hasSrc(text)) return;
    const long = isSentence(text);
    const soft = type === "attr" && long;
    if (/^(title|compare|probe|id)$/.test(type)) this.reg.titles.add(text.trim());
    if (/^(compare|probe|id)$/.test(type)) this.reg.titleNames.add(text.trim());
    if (type === "path") this.reg.path(text, why || WHY.path);
    else if (type === "selector") this.reg.selector(text);
    else if (type === "outer") this.reg.block(text, why);
    else if (!/^(slash|json|tagged|import|title)$/.test(type) && !soft) this.reg.name(text, why || WHY[type]);
    if (/^(import|title|selector|outer|tagged)$/.test(type) || (type === "id" && /[/.]/.test(text)) || (long && type !== "slash" && type !== "json")) {
      if (type === "tagged") this.reg.block(text, WHY.tagged);
    } else this.site(view);
    if (SRC === "en") return; // 코드에 적힌 영어 이름은 셀 수 없이 많고 바꿀 일도 없다
    const trimmed = view.trim();
    if (text.length <= 2000 && trimmed.length) this.emit(trimmed, { kind: "ui" }, { locked: true, why: why || WHY[type] || "코드에서 쓰는 값", lockType: type, soft });
  }

  // ── 자바스크립트 ──
  js(view, c) {
    if (!hasSrc(view.text)) {
      this.remote(view.text);
      return;
    }
    if ((view.text.match(/\b_0x[\da-f]{4,}\b/g) || []).length > 50) {
      this.notes.push({ type: "obfuscated", text: this.field.label });
      return;
    }
    const res = walkJs(view, {
      mode: c.ejs ? "ejs" : c.mvu ? "mvu" : "",
      raw: (v, a, b) => this.raw(v, a, b),
      onName: (v, why, shorthand) => {
        if (!hasSrc(v.text)) return;
        if (c.cls && why === "객체 키") return this.reg.selector(v.text);
        this.reg.name(v.text, why);
        this.site(v, { shorthand });
      },
      onGlobal: (n) => this.reg.block(n, "코드 전체에서 쓰는 변수나 함수 이름"),
      onRegex: (v) => {
        if (c.ejs && hasSrc(v.text) && /(?:lastUserMessage|lastCharMessage|matched_message|matchChatMessages)\b/.test(view.text)) this.notes.push({ type: "chat", text: v.text.slice(0, 60) });
        this.regex(v);
      },
      onComment: this.opts.comments ? (v) => this.flow(v, { kind: "comment" }) : null,
      onString: (v, role) => this.jsString(v, c.cls && !/^lock:(compare|path|probe)$/.test(role) ? "lock:selector" : role, c),
    });
    this.remote(view.text);
    if (res.error) {
      // 읽지 못해도 글자는 보인다. 여기 나오는 낱말만 바꾸지 않으면 된다
      this.notes.push({ type: "parse", text: res.error.message });
      this.reg.unread.add(view.text);
      this.reg.block(view.text, "문법을 읽지 못한 코드에서 쓰임");
      if (this.reg.book && view.text.includes(this.reg.book)) this.reg.bookOdd = true;
    }
  }

  jsString(view, role, c) {
    if (role === "skip") return;
    if (role === "raw") {
      // String.raw: 정규식을 적은 것이면 표식으로, 글이면 글로 다룬다
      if (/\\[sSdDwWb]|\(\?[:=!]/.test(view.text)) return this.regex(view);
      role = "auto";
    }
    const t = view.text;
    this.bookRef(view, role);
    if (role.startsWith("lock:")) {
      const type = role.slice(5);
      if (type === "regex") return this.regex(view);
      if (type === "chat") {
        this.notes.push({ type: "chat", text: t.slice(0, 60) });
        return this.lock(view, type);
      }
      if (type === "wikey") {
        this.reg.usedKeys.add(t.trim());
        return this.lock(view, "title", "월드인포를 불러내는 키워드");
      }
      if (type === "title") this.trigger(view);
      if (type === "title" && (t.includes(FILL) || view.openStart || view.openEnd)) this.titlePart(view);
      if (/^(compare|probe|domtext)$/.test(type)) {
        if (this.reg.buttons.has(t.trim())) return this.button(view);
        if (/[<{]|\n/.test(t)) return this.probe(view);
        if (type === "probe") this.probe(view);
        if (type === "domtext") this.reg.domText.add(t.trim());
      }
      if (this.reg.buttons.has(t.trim()) && type === "key") return this.button(view);
      return this.lock(view, type);
    }
    if (this.reg.wikeys.has(t.trim()) || /^【【[^【】]+】】$/.test(t.trim())) {
      this.reg.usedKeys.add(t.trim());
      return this.lock(view, "title", "월드인포를 불러내는 키워드");
    }
    if (role === "inject") {
      if (this.trigger(view)) return this.lock(view, "title", "월드인포를 불러내는 키워드");
      role = "show";
    }
    if (role === "default") {
      // 다른 칸의 규칙에서 '待评价' 처럼 글자 그대로 견주는 기본값
      const one = this.reg.runs(t);
      if (one.length === 1 && one[0].name === t.trim() && t.trim().length <= 8) return this.lock(view, "enum", "변수의 기본값");
      role = "auto";
    }
    if (role === "css") return this.css(view, c);
    if (role === "log" && !this.opts.logs) return;
    const s = t.trim();
    if (this.reg.buttons.has(s)) return this.button(view);
    // 실행 중에 카드에 써 넣을 스크립트를 문자열로 들고 있는 경우
    if (t.length > 120 && /\n/.test(t) && !/^\s*</.test(t) && (t.match(/(?:^|\n)\s*(?:import|export|const|let|var|function|async|return|if|\/\*|\/\/|\$\()|=>|;\s*(?:\n|$)/g) || []).length > 3 && !parseJs(view).error) return this.js(view, {});
    if (role === "auto") {
      if (this.reg.has(s)) return this.lock(view, "key", this.reg.names.get(s));
      if (this.reg.titles.has(s) && this.reg.asTitle(s)) return this.lock(view, "title");
      if (/^\/[a-z][\w-]*\s/i.test(s)) return this.lock(view, "title", WHY.slash);
      if (!/\n/.test(s) && /^(https?:|\.{0,2}\/|[.#][\w-])|\.(js|css|json|png|jpe?g|webp|gif|mp3|html)$/i.test(s)) return this.lock(view, "id", "주소나 파일 이름");
      if (/^[[{]/.test(s) && /[\]}]$/.test(s)) {
        try {
          JSON.parse(s);
          return this.lock(view, "json");
        } catch {}
      }
    }
    if (SRC === "en") {
      const how = c.cls ? "no" : judge(t, role === "show");
      if (how === "css") this.css(view, c);
      if (how === "maybe") this.emit(view.trim(), { kind: "ui" }, { locked: true, soft: true, why: "글인지 코드인지 확실하지 않은 말", lockType: "maybe" });
      if (how !== "yes") return;
    }
    const prose = t.length > 300 && /\n/.test(t) && !/<(div|span|p|button)\b/i.test(t);
    this.text(view, { ...c, prose: prose && (this.data || DATA_FIELD.test(t)), kind: c.ejs && this.field.kind !== "ui" ? this.field.kind : t.length > 300 && /\n/.test(t) && !/<(div|span|p|button)\b/i.test(t) ? "prompt" : "ui", js: true });
  }

  /** 코드에 적힌 로어북 이름. 어디에 쓰는지 분명한 자리만 새 이름으로 같이 바꾼다 */
  bookRef(view, role) {
    const { book } = this.reg;
    const t = view.text;
    if (!book || !t.includes(book)) return;
    const add = (a, slash) => {
      const v = view.slice(a, a + book.length);
      this.bookSites.push({ name: BOOK, src: book, tokens: [], rs: v.s[0], re: v.e[book.length - 1], enc: v.enc, field: this.field, slash });
    };
    const cmd = role === "lock:slash" || /^\s*\/[a-z]/i.test(t);
    if (cmd) {
      for (let i = t.indexOf(book); i !== -1; i = t.indexOf(book, i + book.length)) {
        if (/[=\s"'|]$/.test(t.slice(0, i)) && /^(?:[\s"'|}]|$)/.test(t.slice(i + book.length))) add(i, true);
        else this.reg.bookOdd = true;
      }
    } else if (t.trim() !== book || view.openStart || view.openEnd) {
      if (role !== "show" && (view.openStart || view.openEnd || !/[\s，。！？,!?<]/.test(t.replace(book, "")))) this.reg.bookOdd = true;
    } else if (role === "lock:title" || (this.reg.bookCode && /^(auto|lock:(id|compare|probe))$/.test(role))) add(t.indexOf(book));
    else if (this.reg.bookCode) this.reg.bookOdd = true;
  }

  button(view) {
    this.emit(view.trim(), { kind: "ui" }, { group: "button" });
  }

  regex(view) {
    if (!hasSrc(view.text)) return;
    registerRegex(this.reg, view.text);
    this.site(view);
  }

  remote(text) {
    for (const m of text.matchAll(/https?:\/\/[^\s'"`<>()\\]+/g))
      if (/\.(m?js|html?)(?:[?#]|$)|\/\+esm$/i.test(m[0]) || /import\s*\(?\s*['"`]$|\.load\(\s*['"`]$/.test(text.slice(Math.max(0, m.index - 24), m.index))) this.notes.push({ type: "remote", text: m[0] });
  }

  css(view) {
    if (!hasSrc(view.text) && !/content\s*:[^;]*\\[0-9a-f]{4}/i.test(view.text)) return;
    const { strings, comments, names } = cssStrings(view);
    this.reg.block(names, "CSS가 찾는 이름");
    for (const s of strings) if (hasSrc(s.text)) this.line(s, { kind: "ui" });
    if (this.opts.comments) for (const x of comments) this.flow(x, { kind: "comment" });
  }

  // ── 변수 초기값 (YAML 또는 JSON): 이름은 잠그고 값만 번역 ──
  vars(view) {
    const m = /^\s*(?:```\w*\s*\n)?\s*(?:<(\w+)>\s*)?([{[])/.exec(view.text);
    view = this.macros(view, {});
    if (m) this.json(view, { vars: true });
    else this.yaml(view);
  }

  json(view, c) {
    const t = view.text;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === "/" && (t[i + 1] === "/" || t[i + 1] === "*")) {
        const line = t[i + 1] === "/";
        let j = t.indexOf(line ? "\n" : "*/", i + 2);
        if (j === -1) j = t.length;
        if (hasSrc(t.slice(i, j))) this.line(view.slice(i + 2, j), { kind: "comment" });
        i = line ? j : j + 1;
        continue;
      }
      if (t[i] !== '"' && t[i] !== "'") {
        const key = BARE_KEY().exec(t.slice(i, i + 80));
        if (key) {
          this.reg.name(key[0], "변수 이름");
          this.site(view.slice(i, i + key[0].length));
          i += key[0].length - 1;
        }
        continue;
      }
      let j = i + 1;
      while (j < t.length && t[j] !== t[i]) j += t[j] === "\\" ? 2 : 1;
      const isKey = /^\s*:/.test(t.slice(j + 1, j + 20));
      if (hasSrc(t.slice(i, j)) || t.slice(i, j).includes("\\u")) {
        const v = this.jsonString(view, i, j);
        if (isKey) {
          this.reg.path(v.text, "변수 이름");
          this.site(v);
        } else if (/^\/\S*$/.test(v.text) && (c.patch || this.reg.isPath(v.text))) this.lock(v, "path");
        else if (this.reg.has(v.text)) this.lock(v, "key", this.reg.names.get(v.text.trim()));
        else this.flow(v, { ...c, kind: "value" });
      }
      i = j;
    }
  }
  jsonString(view, i, j) {
    const bd = new Builder();
    const t = view.text;
    const q = t[i];
    const E = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
    for (let k = i + 1; k < j; ) {
      if (t[k] === "\\" && k + 1 < j) {
        const u = /^\\u([\da-f]{4})/i.exec(t.slice(k, k + 6));
        const len = u ? 6 : 2;
        bd.push(view, k, k + len, u ? String.fromCharCode(parseInt(u[1], 16)) : (E[t[k + 1]] ?? t[k + 1]));
        k += len;
      } else bd.push(view, k, k + 1, t[k++]);
    }
    return bd.done((x) => view.enc(JSON.stringify(x).slice(1, -1).replace(/\\"/g, q === '"' ? '\\"' : '"').replaceAll("'", q === "'" ? "\\'" : "'")));
  }

  yaml(view) {
    const lines = [];
    let at = 0;
    for (const l of view.text.split("\n")) {
      lines.push([at, at + l.length]);
      at += l.length + 1;
    }
    let block = -1;
    const keyRe = new RegExp(`^(\\s*(?:-\\s+)*)(["']?)([^\\s:#"'][^:#"']*?)\\2\\s*:(?=\\s|$)\\s*`);
    for (const [a, b] of lines) {
      const line = view.slice(a, b);
      const t = line.text;
      if (!t.trim()) continue;
      const indent = /^\s*/.exec(t)[0].length;
      if (block >= 0 && indent > block) {
        this.line(line, { kind: "value" });
        continue;
      }
      block = -1;
      if (/^\s*#/.test(t)) {
        this.line(view.slice(a + t.indexOf("#") + 1, b), { kind: "comment" });
        continue;
      }
      const m = keyRe.exec(t);
      if (m && hasSrc(m[3])) {
        this.reg.name(m[3], "변수 이름");
        this.site(line.slice(m[1].length + m[2].length, m[1].length + m[2].length + m[3].length));
      }
      let from = m ? m[0].length : /^\s*(?:-\s+)*/.exec(t)[0].length;
      let val = t.slice(from);
      if (/^[|>][-+\d]*\s*$/.test(val)) {
        block = indent;
        continue;
      }
      const hash = /^(["'])/.test(val) ? -1 : val.search(/\s#/);
      if (hash >= 0) {
        this.line(line.slice(from + hash + 2), { kind: "comment" });
        val = val.slice(0, hash);
      }
      val = val.trimEnd();
      if (!hasSrc(val)) continue;
      const q = /^(["'])(.*)\1$/s.exec(val);
      if (SRC === "en" && !isText(q ? q[2] : val)) continue;
      const v = q ? line.slice(from + 1, from + val.length - 1) : line.slice(from, from + val.length);
      if (this.reg.has(v.text)) this.lock(v, "key", this.reg.names.get(v.text.trim()));
      else if (q) this.emit(v.withEnc(q[1] === "'" ? (x) => x.replaceAll("'", "''") : (x) => x.replace(/["\\]/g, "\\$&")), { kind: "value" });
      else if (/^[[{]/.test(val)) this.json(v, { vars: true });
      else this.emit(v, { kind: "value" }, { wrap: yamlPlain });
    }
  }
}

const yamlPlain = (s) => (/^[\s\-?:,[\]{}#&*!|>'"%@`]|:(\s|$)|\s#|^(true|false|null|~)$|^[\d.]+$/.test(s) ? JSON.stringify(s) : s);
