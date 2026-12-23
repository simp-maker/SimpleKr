// 원문 언어 판별. 엔진 전체가 "이 글자가 원문 언어인가"를 여기에 묻는다.
// 한 번에 카드 하나만 다루므로 원문 언어는 모듈 하나에 두고 useSource() 로 바꾼다.
import { isProse } from "./english.js";

const HAN = "\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
const HANGUL = "\\uac00-\\ud7a3\\u3131-\\u318e\\u1100-\\u11ff";
// chars: 원문 언어의 글자 / word: 이름에 섞일 수 있는 로마자 밖의 글자 / any: 원문이 들어 있는가
const LANGS = {
  zh: { name: "중국어", chars: HAN, word: HAN, any: new RegExp(`[${HAN}]|[\\ud840-\\ud87f][\\udc00-\\udfff]`) },
  ko: { name: "한국어", chars: HANGUL, word: HANGUL + HAN, any: new RegExp(`[${HANGUL}]`) },
  en: { name: "영어", chars: "A-Za-z", word: "\\u00c0-\\u024f", any: /[A-Za-z]{2}/ },
};
export const SOURCES = Object.fromEntries(Object.entries(LANGS).map(([k, v]) => [k, v.name]));

export let SRC = "zh";
export let CHARS = LANGS.zh.chars; // 정규식의 [ ] 안에 넣어 쓴다
export let EXTRA = LANGS.zh.word;
export let WORD = `\\w$${EXTRA}`;
let now = LANGS.zh;
let one = new RegExp(`[${CHARS}]`);

export function useSource(id) {
  now = LANGS[id] || LANGS.zh;
  SRC = LANGS[id] ? id : "zh";
  CHARS = now.chars;
  EXTRA = now.word;
  WORD = `\\w$${EXTRA}`;
  one = new RegExp(`[${CHARS}]`);
}
/** 원문 언어에 따라 달라지는 값을 언어마다 한 번만 만든다 */
export function perSource(make) {
  const made = {};
  return () => (made[SRC] ??= make());
}

export const hasSrc = (s) => now.any.test(s);
/** 글자 하나가 원문 언어인가 */
export const isSrcChar = (ch) => (SRC === "zh" ? now.any : one).test(ch);
const counters = { zh: new RegExp(LANGS.zh.any.source, "g"), ko: new RegExp(LANGS.ko.any.source, "g"), en: /[A-Za-z]+(?:['’][A-Za-z]+)*/g };
/** 원문의 양. 중국어와 한국어는 글자 수, 영어는 낱말 수 */
export const countSrc = (s, id = SRC) => (s.match(counters[id]) || []).length;

const kana = /[\u3041-\u3096\u30a1-\u30fa]/g;
/** 번역할 글인가. code: 스크립트나 HTML 안의 글 */
export function isText(s, code) {
  if (SRC === "en") return isProse(s, code);
  const n = countSrc(s);
  if (!n) return false;
  if (SRC === "ko") return true;
  // 가나가 한자의 1/3을 넘으면 일본어 문장으로 본다
  return (s.match(kana) || []).length * 3 <= n;
}

/** 용어집의 말이 글에 들어 있는가. 영어는 낱말 단위로, 대소문자를 가리지 않고 본다. */
export const termSource = (term) => {
  const s = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return SRC === "en" ? `(?<![A-Za-z])${s}(?![A-Za-z])` : s;
};
export const hasTerm = (text, term) => (SRC === "en" ? new RegExp(termSource(term), "i").test(text) : text.includes(term));

/** 글 묶음이 어느 언어로 쓰였는지 짐작한다. 모르겠으면 "" */
export function detect(texts) {
  const n = { zh: 0, ko: 0, en: 0 };
  for (const t of texts) {
    const plain = t.replace(/<%[\s\S]*?%>|\{\{[^{}]*\}\}|<(script|style)\b[\s\S]*?<\/\1\s*>|<[^<>]*>|https?:\S+|```[\s\S]*?```/gi, " ");
    n.zh += countSrc(plain, "zh") / 1.6;
    n.ko += countSrc(plain, "ko") / 2.6;
    n.en += (plain.match(/(?<![\w$./#-])[A-Za-z][a-z']+(?=[\s.,!?;:)"”*]|$)/g) || []).length;
  }
  // 어느 카드에나 영어 낱말이 조금은 있다
  if (n.zh + n.ko > n.en * 0.15) n.en = 0;
  const [best, second] = Object.entries(n).sort((a, b) => b[1] - a[1]);
  return best[1] >= 3 && best[1] > second[1] * 1.5 ? best[0] : "";
}
