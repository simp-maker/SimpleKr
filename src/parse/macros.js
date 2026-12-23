/** {{매크로}} 구간 찾기 (중첩 허용). JS의 }} 와 헷갈리지 않게 매크로다운 첫 글자만 인정한다. */
export function findMacros(text) {
  const out = [];
  let i = 0;
  while ((i = text.indexOf("{{", i)) !== -1) {
    if (!/[\p{L}_/.!$#?~>*\ua840]/u.test(text.slice(i + 2).trimStart()[0] || "")) {
      i += 2;
      continue;
    }
    let depth = 0;
    let j = i;
    let end = -1;
    for (; j < text.length; j++) {
      if (text.startsWith("{{", j)) {
        depth++;
        j++;
      } else if (text.startsWith("}}", j)) {
        depth--;
        j++;
        if (!depth) {
          end = j + 1;
          break;
        }
      }
    }
    if (end === -1) {
      i += 2;
      continue;
    }
    out.push({ a: i, b: end });
    i = end;
  }
  return out;
}

/** <% EJS %> 구간 찾기 */
export function findEjs(text) {
  return [...text.matchAll(/<%[\s\S]*?%>/g)].map((m) => ({ a: m.index, b: m.index + m[0].length }));
}

/**
 * 칸 하나에 흩어진 <% … %> 를 이어서 프로그램 하나로 본다. 글자 위치가 그대로라서 JS 파서의 결과를 원문에 바로 쓸 수 있다.
 * EJS가 하는 대로 문장은 "; 코드", 출력은 "; (식);" 이 된다. 태그 밖의 글은 빈칸.
 */
export function ejsProgram(text) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  let out = "";
  let at = 0;
  for (const { a, b } of findEjs(text)) {
    const raw = text.slice(a, b);
    out += blank(text.slice(at, a));
    at = b;
    const open = /^<%[-=_#%]?/.exec(raw)[0];
    const close = /[-_]?%>$/.exec(raw)[0];
    const code = raw.slice(open.length, raw.length - close.length);
    if (/[#%]$/.test(open.slice(2)) || raw.length < open.length + close.length) out += blank(raw);
    else if (/[-=]$/.test(open)) out += "; (" + code.replace(/;(?=\s*$)/, " ") + ")" + ";".padStart(close.length - 1);
    else out += ";".padEnd(open.length) + code + "\n".padEnd(close.length);
  }
  return out + blank(text.slice(at));
}

const NAMES = /^\{\{\s*(user|char|persona)\s*\}\}$/i;
export const isNameMacro = (s) => NAMES.test(s) || /^<(user|char|bot)>$/i.test(s);

/** 매크로에서 변수 이름이 있는 구간들 [[a, b]]. 모르는 매크로면 null */
export function macroNames(t) {
  const parts = [];
  let at = 2;
  for (const p of t.slice(2, -2).split("::")) {
    parts.push([at, at + p.length]);
    at += p.length + 2;
  }
  const cmd = t.slice(...parts[0]).trim().toLowerCase();
  if (/^(random|pick|\/\/|comment)/.test(cmd)) return [];
  if (/variable/.test(cmd)) return parts.slice(1);
  if (/^(set|add|get|inc|dec|has|delete|flush)\w*var$/.test(cmd)) return parts.slice(1, 2);
  return null;
}
