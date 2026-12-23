import { openText } from "../src/card/document.js";
import { analyze, buildField, verifyField } from "../src/core/project.js";

/** 문법을 깨뜨리기 쉬운 글자를 일부러 넣은 가짜 번역. 자리 표시는 순서대로 모두 넣는다. */
export const fake = (u) => `가짜 "번역" 'x' \`y\` \\ </script> \${z} ${u.tokens.map((t) => t.tok).join(" 과 ")} 끝`;

export function run(name, text, get = (u) => (u.locked ? null : fake(u)), opts) {
  const doc = openText(name, text);
  const res = analyze(doc, opts);
  const out = doc.fields.map((f) => {
    const t = buildField(f, res.units.filter((u) => u.field === f), get);
    return { f, text: t, bad: verifyField(f, t) };
  });
  return { ...res, doc, out, text: out[0].text, bad: out.map((o) => o.bad).filter(Boolean) };
}
export const srcs = (r) => r.units.filter((u) => !u.locked).map((u) => u.src);
export const locks = (r) => r.units.filter((u) => u.locked).map((u) => u.src);
/** {원문: 번역} 표대로 바꾼 결과 */
export const put = (name, text, map) => run(name, text, (u) => (u.locked ? null : map[u.src])).text;
