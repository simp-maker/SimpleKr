import { hasSrc, SRC } from "../core/cjk.js";
import { judge } from "../core/english.js";
import { isUpdater } from "./externals.js";
import { parseJs } from "../parse/js.js";
import { View } from "../core/view.js";
import { isPng, readCard, writeCard } from "./png.js";

// 파일을 열어 "번역할 수 있는 칸(field)" 목록으로 펼친다. 칸마다 쓰임을 알기 때문에 다루는 방법이 다르다.
//  kind  번역 말투를 정하는 종류: story 이야기 / prompt AI 지시문 / ui 화면 글 / title 관리용 제목 / name / key / value
//  type  파싱 방법: text(기본) / js / css / vars 변수 초기값 / regex / json / lock / button / comment / wikey

export async function openFile(name, bytes) {
  const doc = { name, format: "text", fields: [], keyLists: [], mirrors: [], notes: [] };
  if (isPng(bytes)) {
    const cards = await readCard(bytes);
    if (!cards.chara && !cards.ccv3) throw new Error("이 그림에는 캐릭터 카드 정보가 없어요.");
    doc.format = "png";
    doc.cards = cards;
    doc.root = cards.ccv3 || cards.chara;
    doc.bytes = bytes;
    card(doc, doc.root);
    return doc;
  }
  const text = new TextDecoder().decode(bytes).replace(/^\ufeff/, "");
  return openText(name, text, doc);
}

export function openText(name, text, doc = { name, format: "text", fields: [], keyLists: [], mirrors: [], notes: [] }) {
  const ext = /\.(\w+)$/.exec(name)?.[1].toLowerCase() || "";
  if (/^\s*[{[]/.test(text) && ext !== "js" && ext !== "css") {
    try {
      doc.root = JSON.parse(text);
    } catch {}
  }
  if (doc.root && typeof doc.root === "object") {
    doc.format = "json";
    doc.indent = /^[{[]\r?\n([ \t]+)/.exec(text)?.[1] || 0;
    json(doc, doc.root);
    return doc;
  }
  const looksJs = /^\s*(?:\/\/|\/\*|import\b|export\b|\(?(?:async\s+)?(?:function|\()|(?:const|let|var)\s+[\w$[{]|\$\(|["']use strict)/;
  const plain = !/^(html?|md|ya?ml)$/.test(ext) && !/^\s*</.test(text);
  const isJs = /^(js|mjs|cjs)$/.test(ext) || (plain && ext !== "css" && (looksJs.test(text) || (/[=(][\s\S]*[;)}]/.test(text) && !parseJs(View.root(text)).error)));
  const type = isJs ? "js" : ext === "css" ? "css" : "text";
  doc.root = { text };
  add(doc, { section: "내용", label: name, obj: doc.root, key: "text", kind: /^html?$/.test(ext) || type !== "text" ? "ui" : "prompt", type });
  return doc;
}

function add(doc, f) {
  const text = f.obj?.[f.key];
  if (typeof text !== "string" || !text) return;
  doc.fields.push({ id: doc.fields.length, type: "text", kind: "prompt", text, ...f });
}

function json(doc, o) {
  if (o.data && typeof o.data === "object" && (o.spec || o.data.first_mes !== undefined)) return card(doc, o);
  if (typeof o.first_mes === "string" || typeof o.char_name === "string") return card(doc, o);
  if (o.entries && typeof o.entries === "object") {
    doc.label = "로어북";
    return book(doc, o);
  }
  const list = Array.isArray(o) ? o : [o];
  if (list.length && list.every((x) => x && typeof x.findRegex === "string")) {
    doc.label = "정규식";
    return regexes(doc, list);
  }
  if (list.length && list.every((x) => x && (x.type === "script" || x.type === "folder" || (typeof x.content === "string" && ("buttons" in x || "button" in x))))) {
    doc.label = "스크립트";
    return scripts(doc, list);
  }
  if (Array.isArray(o.prompts)) {
    doc.label = "프리셋";
    o.prompts.forEach((p, i) => {
      add(doc, { section: "프롬프트", label: p.name || `#${i + 1}`, obj: p, key: "name", kind: "title" });
      add(doc, { section: "프롬프트", label: p.name || `#${i + 1}`, obj: p, key: "content" });
    });
    for (const k in o) if (typeof o[k] === "string" && readable(o[k]) && (SRC !== "en" || /prompt|nudge|format|message|text/i.test(k))) add(doc, { section: "프리셋 설정", label: k, obj: o, key: k });
    return extensions(doc, o.extensions);
  }
  doc.label = "JSON";
  any(doc, o, "");
}

/** 쓰임을 모르는 칸의 값이 사람이 읽는 글인가. 영어는 설정 값과 헷갈리므로 문장만 고른다 */
const readable = (s) => hasSrc(s) && (SRC !== "en" || judge(s, false) === "yes");

const PLAIN_LOCK = /^(id|uid|uuid|type|key|identifier|creator|version|character_version|world|avatar|role|url|src|path|icon|model|message|script)$/i;
function any(doc, o, path) {
  for (const k in o) {
    const v = o[k];
    const label = path ? `${path}.${k}` : k;
    if (typeof v === "string") {
      // 인스트럭트 템플릿의 "user", "[INST]" 같은 표식은 모델이 알아보는 말이다
      if (readable(v) && !(SRC === "en" && /sequence|suffix|prefix|separator|^stop/i.test(k))) add(doc, { section: "내용", label, obj: o, key: k, kind: v.length > 120 ? "prompt" : "ui", type: /css/i.test(k) ? "css" : PLAIN_LOCK.test(k) ? "lock" : "text" });
    } else if (v && typeof v === "object") any(doc, v, label);
    if (hasSrc(k)) (doc.keyNames ??= []).push(k);
  }
}

const TEXTS = [
  ["name", "이름", "name"],
  ["nickname", "별명", "name"],
  ["description", "설명", "prompt"],
  ["personality", "성격", "prompt"],
  ["scenario", "시나리오", "prompt"],
  ["first_mes", "첫 메시지", "story"],
  ["mes_example", "대화 예시", "story"],
  ["system_prompt", "시스템 프롬프트", "prompt"],
  ["post_history_instructions", "마지막 지시문", "prompt"],
  ["creator_notes", "제작자 노트", "ui"],
  ["creatorcomment", "제작자 노트", "ui"],
];

function card(doc, root) {
  doc.label = "봇카드";
  const d = root.data && typeof root.data === "object" ? root.data : root;
  doc.title = d.name || root.name;
  for (const [key, label, kind] of TEXTS) {
    if (d !== root && key === "creatorcomment") continue;
    const section = /mes/.test(key) ? "인사말과 대화" : "카드 정보";
    add(doc, { section, label, obj: d, key, kind });
  }
  if (d !== root) {
    const pairs = [...TEXTS.map(([k]) => [k, k]), ["creatorcomment", "creator_notes"]];
    for (const [top, inner] of pairs) if (typeof root[top] === "string" && root[top] && root[top] === d[inner]) doc.mirrors.push([root, top, d, inner]);
    if (Array.isArray(root.tags) && root.tags !== d.tags && JSON.stringify(root.tags) === JSON.stringify(d.tags)) doc.mirrors.push([root, "tags", d, "tags"]);
  }
  for (const k of ["alternate_greetings", "group_only_greetings"])
    (d[k] || []).forEach((_, i) => add(doc, { section: "인사말과 대화", label: `다른 인사말 ${i + 1}`, obj: d[k], key: i, kind: "story" }));
  (Array.isArray(d.tags) ? d.tags : []).forEach((_, i) => add(doc, { section: "카드 정보", label: "태그", obj: d.tags, key: i, kind: "ui" }));
  if (d.character_book) book(doc, (doc.book = d.character_book));
  extensions(doc, d.extensions);
}

function book(doc, b) {
  if (b.name) add(doc, { section: "로어북", label: "로어북 이름", obj: b, key: "name", type: "lock", title: true, book: b === doc.book, why: "카드와 로어북을 잇는 이름" });
  const list = Array.isArray(b.entries) ? b.entries : Object.values(b.entries || {});
  list.forEach((e, i) => {
    const label = e.comment || e.name || `항목 ${i + 1}`;
    const base = { section: "로어북", label };
    add(doc, { ...base, part: "제목", obj: e, key: "comment", kind: "title", type: "comment" });
    if (e.name && e.name === e.comment) doc.mirrors.push([e, "name", e, "comment"]);
    const vars = /initvar|\[InitialVariables\]/i.test(e.comment || e.name || "") || /^(?:@@[^\n]*\n)*@@initial_variables\b/.test(e.content || "");
    const data = vars || /mvu|变量|變量|variable|状态栏|狀態欄|변수|상태창/i.test(label) || undefined;
    if ((e.comment || e.name || "").trim().toLowerCase() === "[config_override]") {
      // MVU가 카드별 설정을 저장하는 항목. 이 안의 정규식은 다른 항목을 제목으로 고른다
      for (const m of (e.content || "").matchAll(/名单正则["']?\s*:\s*("(?:[^"\\]|\\.)*"|'[^'\n]*'|[^\n,}]+)/g)) {
        try {
          const s = m[1][0] === '"' ? JSON.parse(m[1]) : m[1].trim().replace(/^'|'$/g, "");
          const body = /^\/(.+)\/([a-z]*)$/s.exec(s);
          if (hasSrc(s)) (doc.configs ??= []).push(body ? new RegExp(body[1], body[2].replace(/[gy]/g, "")) : new RegExp(s, "i"));
        } catch {}
      }
      return add(doc, { ...base, part: "내용", obj: e, key: "content", type: "lock", quiet: true, why: "MVU 설정" });
    }
    add(doc, { ...base, part: "내용", obj: e, key: "content", type: vars ? "vars" : "text", data });
    const logic = e.selectiveLogic ?? e.extensions?.selectiveLogic ?? 0;
    for (const [k, part, any] of [["keys", "키워드", true], ["key", "키워드", true], ["secondary_keys", "보조 키워드", false], ["keysecondary", "보조 키워드", false]]) {
      if (!Array.isArray(e[k]) || !e[k].length) continue;
      e[k].forEach((_, j) => add(doc, { ...base, part, obj: e[k], key: j, kind: "key", type: "wikey" }));
      // 하나만 맞아도 되는 조건일 때만 원래 키워드를 함께 남길 수 있다 (0 AND ANY, 2 NOT ANY)
      doc.keyLists.push({ arr: e[k], before: [...e[k]], keep: any || logic === 0 || logic === 2 });
    }
  });
}

function extensions(doc, x) {
  if (!x || typeof x !== "object") return;
  add(doc, { section: "카드 정보", label: "연결된 로어북", obj: x, key: "world", type: "lock", title: true, book: !!x.world && x.world === doc.book?.name, why: "카드와 로어북을 잇는 이름" });
  if (x.depth_prompt) add(doc, { section: "카드 정보", label: "캐릭터 노트", obj: x.depth_prompt, key: "prompt" });
  if (Array.isArray(x.regex_scripts)) regexes(doc, x.regex_scripts);
  if (Array.isArray(x.TavernHelper_scripts)) scripts(doc, x.TavernHelper_scripts);
  const th = x.tavern_helper && (Array.isArray(x.tavern_helper) ? Object.fromEntries(x.tavern_helper.filter((e) => Array.isArray(e))) : x.tavern_helper);
  if (th) {
    if (Array.isArray(th.scripts)) scripts(doc, th.scripts);
    if (th.variables) variables(doc, th.variables, "스크립트", "카드 변수");
  }
  const seen = new Set(["world", "depth_prompt", "regex_scripts", "TavernHelper_scripts", "tavern_helper"]);
  for (const k in x) if (!seen.has(k) && SRC !== "en" && hasSrc(JSON.stringify(x[k]) ?? "")) doc.notes.push({ type: "extension", text: k });
}

function regexes(doc, list) {
  list.forEach((r, i) => {
    const base = { section: "정규식", label: r.scriptName || `정규식 ${i + 1}` };
    add(doc, { ...base, part: "제목", obj: r, key: "scriptName", kind: "title", type: "comment" });
    add(doc, { ...base, part: "찾을 식", obj: r, key: "findRegex", type: "regex" });
    const s = r.replaceString;
    if (typeof s !== "string") return;
    let data = false;
    if (/^\s*[{[]/.test(s))
      try {
        data = typeof JSON.parse(s) === "object";
      } catch {}
    if (data) doc.notes.push({ type: "data", text: base.label });
    else add(doc, { ...base, part: "바꿀 내용", obj: r, key: "replaceString", kind: "ui", replace: true });
  });
}

function scripts(doc, list) {
  for (const it of list) {
    if (!it || typeof it !== "object") continue;
    const kids = it.type === "folder" && [it.scripts, it.value, it.children].find(Array.isArray);
    if (kids) {
      add(doc, { section: "스크립트", label: it.name || "폴더", part: "폴더 이름", obj: it, key: "name", kind: "title", type: "comment" });
      scripts(doc, kids);
      continue;
    }
    const s = it.type === "script" && it.value && typeof it.value === "object" ? it.value : it;
    if (typeof s.content === "string" && isUpdater(s.content)) (doc.updaters ??= []).push(it.enabled === undefined && s !== it ? s : it);
    const base = { section: "스크립트", label: s.name || "스크립트" };
    add(doc, { ...base, part: "제목", obj: s, key: "name", kind: "title", type: "comment" });
    add(doc, { ...base, part: "코드", obj: s, key: "content", kind: "ui", type: "js" });
    add(doc, { ...base, part: "설명", obj: s, key: "info", kind: "ui" });
    const buttons = s.button?.buttons || s.buttons || [];
    for (const b of Array.isArray(buttons) ? buttons : []) add(doc, { ...base, part: "버튼", obj: b, key: "name", kind: "ui", type: "button", code: s.content || "" });
    if (s.data) variables(doc, s.data, "스크립트", s.name);
  }
}

function variables(doc, o, section, label) {
  for (const k in o) {
    if (hasSrc(k)) (doc.keyNames ??= []).push(k);
    if (typeof o[k] === "string") {
      if (SRC !== "en" && hasSrc(o[k])) add(doc, { section, label, part: "저장된 값", obj: o, key: k, type: "lock", why: "스크립트 설정 값" });
    } else if (o[k] && typeof o[k] === "object") variables(doc, o[k], section, label);
  }
}

/**
 * 번역을 반영한 파일 내용을 만든다. text(field) 는 그 칸의 최종 글.
 * 원본 객체는 건드리지 않고, 끝나면 되돌린다.
 */
export async function exportDoc(doc, text, { keepKeys, usedKeys = new Set(), stopUpdaters = true }) {
  const undo = [];
  const put = (obj, key, v) => {
    undo.push([obj, key, obj[key]]);
    obj[key] = v;
  };
  const arrays = [];
  try {
    for (const f of doc.fields) put(f.obj, f.key, text(f));
    if (stopUpdaters) for (const s of doc.updaters || []) if (s.enabled) put(s, "enabled", false);
    for (const [a, k, b, j] of doc.mirrors) put(a, k, b[j]);
    for (const l of doc.keyLists) {
      const used = (k) => usedKeys.has(String(k).trim());
      // 모두 맞아야 하는 조건에 둘 다 넣으면 절대 안 켜진다. 코드가 부르는 키워드는 원문만 남긴다
      const now = l.arr.flatMap((v, i) => (v === l.before[i] ? [v] : !l.keep && used(l.before[i]) ? [l.before[i]] : v.split(/\s*[,，]\s*/).filter(Boolean)));
      const out = !l.keep ? now : keepKeys ? [...now, ...l.before] : [...now, ...l.before.filter(used)];
      arrays.push([l.arr, l.before]);
      l.arr.splice(0, l.arr.length, ...new Set(out));
    }
    if (doc.format === "text") return new TextEncoder().encode(doc.root.text);
    if (doc.format === "json") return new TextEncoder().encode(JSON.stringify(doc.root, null, doc.indent));
    const cards = {};
    for (const k of ["chara", "ccv3"]) {
      if (!doc.cards[k]) continue;
      const own = doc.cards[k];
      cards[k] = own === doc.root ? own : { ...doc.root, spec: own.spec, spec_version: own.spec_version };
      if (own.spec === undefined) delete cards[k].spec, delete cards[k].spec_version;
    }
    return await writeCard(doc.bytes, cards);
  } finally {
    for (const [arr, before] of arrays) arr.splice(0, arr.length, ...before);
    for (const [o, k, v] of undo.reverse()) o[k] = v;
  }
}
