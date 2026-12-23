import { countSrc, SRC } from "../core/cjk.js";

const PUNCT = [
  [/[，、](?=\S)(?!["'”’」』）)])/g, ", "],
  [/[，、]/g, ","],
  [/([。！？])(?=[\p{L}\d“‘「⟦{])/gu, "$1 "],
  [/。/g, "."],
  [/！/g, "!"],
  [/？/g, "?"],
  [/：(?=\S)/g, ": "],
  [/：/g, ":"],
  [/；(?=\S)/g, "; "],
  [/；/g, ";"],
  [/（/g, "("],
  [/）/g, ")"],
  [/～/g, "~"],
  [/％/g, "%"],
  [/[\u3000]/g, " "],
];

/** 남은 중국식 문장부호를 한국어식으로 바꾸고, 군더더기를 턴다 */
export function tidy(t, src) {
  t = String(t).replace(/\s*\r?\n\s*/g, " ").trim();
  for (const [re, to] of PUNCT) t = t.replace(re, to);
  // 원문에 없던 따옴표나 백틱이 통째로 감싸고 있으면 벗긴다
  const m = /^(["'`])([\s\S]*)\1$/.exec(t);
  if (m && !src.trim().startsWith(m[1])) t = m[2];
  return t;
}

/** 원문이 덜 번역됐을 때의 이유 */
export const LEFT = { zh: "중국어가 남음", ko: "한국어가 남음", en: "영어가 남음" };

/** 번역문 검사. { error } 면 쓰지 않고 다시 요청한다. { warn } 은 표시만 한다. */
export function check(u, t, target = "ko") {
  if (!t.trim()) return { error: "번역이 비어 있음", hint: "translation is empty" };
  for (const k of u.tokens) {
    const n = t.split(k.tok).length - 1;
    if (k.name ? n < 1 : n !== 1) {
      return { error: `${k.name ? k.tok : k.hint} 자리가 ${n ? "여러 번 나옴" : "빠짐"}`, hint: `${k.tok} must appear ${k.name ? "in the translation" : "exactly once"} (found ${n})` };
    }
  }
  const known = new Set(u.tokens.map((k) => k.tok));
  const extra = (t.match(/⟦[^⟧]*⟧?|⟧/g) || []).find((x) => !known.has(x));
  if (extra) return { error: `없던 자리 표시 ${extra}`, hint: `${extra} does not exist in the source` };
  const tag = (t.match(/<\/?[a-z][^<>]*>|\{\{[^{}]*\}\}|<%/gi) || []).find((x) => !u.src.includes(x) && !known.has(x));
  if (tag) return { error: `원문에 없던 ${tag.slice(0, 30)}`, hint: `${tag.slice(0, 30)} does not exist in the source` };
  const open = [];
  for (const k of u.tokens) {
    const m = /^<(\/?)([a-z][\w-]*)/i.exec(k.hint);
    if (!m || k.name) continue;
    if (!m[1]) open.push([m[2], k.tok]);
    else {
      const i = open.findLastIndex((x) => x[0] === m[2]);
      if (i >= 0 && t.indexOf(open.splice(i, 1)[0][1]) > t.indexOf(k.tok)) return { error: "태그 순서가 뒤집힘", hint: `opening tag must come before ${k.tok}` };
    }
  }
  // <% if … %> … <% } %> 의 순서가 바뀌면 코드가 깨진다
  const stmts = u.tokens.filter((k) => /^<%[^-=]/.test(k.hint)).map((k) => t.indexOf(k.tok));
  if (stmts.some((x, i) => i && x < stmts[i - 1])) return { error: "조건문 순서가 뒤집힘", hint: "keep the <% %> placeholders in their original order" };
  let plain = t;
  for (const k of u.tokens) plain = plain.replaceAll(k.tok, "");
  const left = countSrc(plain);
  const own = (plain.match(target === "en" ? /[a-z]+/gi : /[가-힣]/g) || []).length;
  if (SRC === "en") {
    // 상표나 HP 같은 말은 영어로 남을 수 있다. 문장이 통째로 남은 것만 거른다
    if ((!own && left > 2) || (left > 6 && left > own * 0.5)) return { error: LEFT.en, hint: "English text is left untranslated" };
    if (!own) return { warn: "저장해도 돼요. 번역하지 않고 영어 그대로예요" };
    return /[a-z]{2,}(?: [a-z']+){4,}/.test(plain) ? { warn: "저장해도 돼요. 번역에 영어 문장이 남아 있어요" } : {};
  }
  if (left && left >= own * 0.2) return { error: LEFT[SRC], hint: `${SRC === "ko" ? "Korean" : "Chinese"} text is left untranslated` };
  if (target === "ko" && !own && /[a-z]{3,} [a-z]{2,} [a-z]{2,}/i.test(plain) && !/[a-z]{3,} [a-z]{2,} [a-z]{2,}/i.test(u.src)) return { error: "한국어가 아님", hint: "the translation must be in Korean" };
  if (plain.length > u.src.length * (target === "en" ? 12 : 7) + 60) return { error: "원문보다 지나치게 김", hint: "output only the translation, no explanation" };
  return left ? { warn: `저장해도 돼요. 번역에 ${SRC === "ko" ? "한글이" : "한자가"} 남아 있어요` } : {};
}
