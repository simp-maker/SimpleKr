import { hasSrc, perSource, SRC, WORD } from "./cjk.js";

const RUN = perSource(() => new RegExp(`[${WORD}]+`, "g"));
/**
 * 글에서 원문 언어가 든 낱말(이름 하나)들: [{a, b, name}]
 * 한국어 이름은 "현재 위치"처럼 띄어 쓰기도 한다. phrases 에 든 말은 띄어쓰기가 있어도 이름 하나로 본다.
 */
export function runsOf(s, phrases) {
  const runs = [...s.matchAll(RUN())].map((m) => ({ a: m.index, b: m.index + m[0].length, name: m[0] }));
  if (!phrases?.size) return runs.filter((r) => hasSrc(r.name));
  const out = [];
  for (let i = 0; i < runs.length; i++) {
    let end = i;
    for (let j = i + 1; j < runs.length && j < i + 6 && s.slice(runs[j - 1].b, runs[j].a) === " "; j++) if (phrases.has(s.slice(runs[i].a, runs[j].b))) end = j;
    const r = { a: runs[i].a, b: runs[end].b, name: s.slice(runs[i].a, runs[end].b) };
    if (hasSrc(r.name)) out.push(r);
    i = end;
  }
  return out;
}
const PHRASE = perSource(() => new RegExp(`^[${WORD}]+(?: [${WORD}]+){1,4}$`));

/** 이름이 아니라 문장인 글. 비교는 통째로 하므로 낱말을 바꾸지 않는다. */
export const isSentence = (s) => (SRC === "zh" ? /[，。！？；、]/ : /[!?…]|[.,;](?:\s|$)/).test(s) || s.length > 40;

const MARK = perSource(() => new RegExp(`[^${WORD} ]+`));

export const BOOK = "\u0000book"; // 코드 속 로어북 이름 자리를 가리키는 이름
export const CHAT_WORD = "채팅 글에서 찾는 말";

// 카드 전체에서 "코드가 이름으로 쓰는 원문"를 모은 명단. 여기 있는 말은 자리에 따라 번역하지 않는다.
export class Registry {
  names = new Map(); // 이름 -> 어디서 쓰였는지
  marks = new Map(); // 정규식이나 태그가 찾는 표식 낱말 -> 이유
  tags = new Set(); // 닫는 태그가 있거나 코드가 찾는 <태그>
  regexLits = new Set(); // 정규식이 찾는 글자 그대로의 조각
  probes = new Set(); // includes('…') 처럼 일부만 비교하는 말
  buttons = new Map(); // 스크립트 버튼 이름
  domText = new Set(); // 화면에 보이는 글과 비교하는 말
  wikeys = new Set(); // 월드인포 키워드 중 【【…】】 처럼 코드가 불러내려고 만든 것
  keys = []; // 카드에 든 로어북 키워드 전부
  configs = []; // 제목으로 항목을 고르는 설정(정규식)
  unread = new Set(); // 문법을 읽지 못해 원문으로 둔 코드
  titleNames = new Set(); // 그중 통일 번역하면 제목과 어긋날 수 있는 말
  titles = new Set(); // 월드인포나 스크립트의 제목으로 찾을 수 있는 말
  phrases = new Set(); // 띄어쓰기가 든 이름 (한국어)
  book = null; // 카드에 든 로어북의 이름
  bookOdd = false; // 로어북 이름을 어디에 쓰는지 확실하지 않은 자리가 있는가
  bookCode = false; // 월드인포를 직접 뒤지는 코드가 있는가
  titleParts = new Set(); // "阶段" + n 처럼 이어 붙여서 월드인포 제목을 만드는 조각
  usedKeys = new Set(); // 그중 코드가 실제로 부르는 것
  blocks = new Map(); // 통일 번역도 하면 안 되는 낱말 -> 이유
  fragments = new Set(); // 이름의 일부만 이어 붙이는 조각

  name(value, why) {
    if (typeof value !== "string" || !hasSrc(value) || value.length > 80) return;
    const v = value.trim();
    this.phrase(v);
    if (!this.names.has(v) || this.names.get(v) === CHAT_WORD) this.names.set(v, why);
  }
  phrase(v) {
    if (SRC === "ko" && v.length <= 30 && !isSentence(v) && PHRASE().test(v)) this.phrases.add(v);
  }
  runs(value) {
    return runsOf(value, this.phrases);
  }
  /** '角色.好感度[0]' 같은 경로: 통째로, 그리고 마디마다 */
  path(value, why) {
    if (!hasSrc(value) || value.length > 200) return;
    this.name(value, why);
    for (const p of value.split(SRC === "zh" ? /[.[\]/'"\s:]+/ : /[.[\]/'":]+/)) if (hasSrc(p)) this.name(p, why);
  }
  mark(value, why) {
    if (SRC === "ko") for (const p of value.split(MARK())) this.phrase(p.trim());
    for (const r of this.runs(value)) if (!this.marks.has(r.name)) this.marks.set(r.name, why);
  }
  block(value, why) {
    for (const r of [...runsOf(value), ...(this.phrases.size ? this.runs(value) : [])]) if (!this.blocks.has(r.name)) this.blocks.set(r.name, why);
  }
  has(value) {
    return this.names.has(value.trim());
  }
  /** 코드가 이 말을 제목으로 찾을 수 있는가. 변수 이름으로만 쓰는 말은 제목과 같아도 상관없다. */
  asTitle(value) {
    const v = value.trim();
    return this.titles.has(v) || (this.bookCode && this.names.has(v)) || this.configs.some((re) => re.test(value)) || [...this.unread].some((x) => x.includes(v));
  }
  isPath(value) {
    const parts = value.split(/[.[\]/'"]+/).filter((p) => hasSrc(p));
    return parts.length > 0 && parts.every((p) => this.names.has(p) || /^\$?\{/.test(p));
  }
  selector(value) {
    for (const m of value.matchAll(new RegExp(`[\\-${WORD}]+`, "g"))) this.name(m[0], "선택자");
    this.block(value, "화면 요소(class, id)를 찾는 이름");
  }

  /** 낱말 단위 이름표: 이름 -> { why, block } */
  words() {
    const out = new Map();
    const add = (s, why) => {
      for (const r of this.runs(s)) if (!out.has(r.name)) out.set(r.name, { why });
    };
    for (const [n, why] of this.names) if (!isSentence(n)) add(n, why);
    for (const [n, why] of this.marks) add(n, why);
    for (const [n, w] of out) {
      if (this.blocks.has(n)) w.block = this.blocks.get(n);
      else if (n.length > (SRC === "ko" ? 30 : 20)) w.block = "이름이 아니라 문장";
      else for (const f of this.fragments) if (n.includes(f)) Object.assign(w, { block: `코드가 "${f}"만 떼어 찾거나 이어 붙임`, soft: true });
    }
    return out;
  }
}
