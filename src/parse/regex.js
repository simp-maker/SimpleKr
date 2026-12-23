import { hasSrc } from "../core/cjk.js";

/** 정규식이 "글자 그대로" 찾는 중국어 조각들. AI 출력 형식과 맞물려 있어서 번역하면 안 된다. */
export function regexLiterals(source) {
  const out = [];
  let run = "";
  const flush = () => {
    if (hasSrc(run)) out.push(run);
    run = "";
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      const n = source[++i];
      if (n === undefined) break;
      if (/[a-zA-Z0-9]/.test(n)) flush();
      else run += n;
    } else if (c === "[") {
      flush();
      let cls = "";
      for (i++; i < source.length && source[i] !== "]"; i++) {
        if (source[i] === "\\") i++;
        cls += source[i] ?? "";
      }
    } else if (/[*?+{]/.test(c)) {
      run = run.slice(0, -1);
      flush();
      if (c === "{") while (i < source.length && source[i] !== "}") i++;
    } else if (/[.^$|()}]/.test(c)) {
      flush();
      if (c === "(" && source[i + 1] === "?") {
        i++;
        if (source[i + 1] === "<" && /[\w$]/.test(source[i + 2] || "")) while (i < source.length && source[i] !== ">") i++;
        else while (/[:=!<]/.test(source[i + 1] || "")) i++;
      }
    } else run += c;
  }
  flush();
  return out;
}

/** "/본문/flags" 꼴이면 본문의 [시작, 끝] */
export function regexBody(s) {
  const m = /^(\s*\/)([\s\S]+)\/[a-z]*\s*$/i.exec(s);
  return m ? [m[1].length, m[1].length + m[2].length] : [0, s.length];
}

export function registerRegex(reg, source) {
  if (!hasSrc(source)) return;
  for (const lit of regexLiterals(source)) {
    // 태그와 괄호 표식은 따로 떨어져 나올 수 있어서 조각으로도 기억한다
    const parts = [lit, ...lit.split(/(<\/?[^<>]+>)/), ...(lit.match(/[【[（(「『][^】\]）)」』]+[】\]）)」』]/g) || [])];
    for (const p of parts) if (hasSrc(p)) reg.regexLits.add(p);
    reg.mark(lit, "정규식이 찾는 표식");
    const tag = /^<?\/?([^<>\s/]+)>?$/.exec(lit);
    if (tag && /[<>]/.test(lit)) reg.tags.add(tag[1]);
  }
  // 글자 묶음 [..], 이름 붙은 그룹, 마지막 글자만 반복되는 낱말은 통째로 바꿀 수 없다
  const why = "정규식 안에서 글자 단위로 쓰임";
  for (const m of source.matchAll(/\[(?:\\.|[^\]\\])*\]|\(\?<[^=!>][^>]*>|\\k<[^>]*>/g)) reg.block(m[0], why);
  for (const m of source.matchAll(/([^\s\\()[\]{}|.*+?^$/<>【】:：]+)[*+?{]/g)) if (m[1].length > 1) reg.block(m[1], why);
}
