import { Builder } from "../core/view.js";

const CSS_ESC = { "\n": "\\A " };

/** CSS에서 눈에 보이는 글은 content: "…" 뿐이다. 나머지는 손대지 않는다. */
export function cssStrings(view) {
  const t = view.text;
  const out = [];
  const comments = [];
  let names = "";
  let decl = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "/" && t[i + 1] === "*") {
      let j = t.indexOf("*/", i + 2);
      if (j === -1) j = t.length;
      comments.push(view.slice(i + 2, j));
      i = j + 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < t.length && t[j] !== c && t[j] !== "\n") j += t[j] === "\\" ? 2 : 1;
      if (/(^|\s)content\s*:/.test(decl)) out.push(decode(view, i + 1, Math.min(j, t.length), c));
      decl += '""';
      i = j;
    } else if (c === "{" || c === "}" || c === ";") {
      names += decl + " ";
      decl = "";
    } else decl += c;
  }
  return { strings: out, comments, names: names + decl };
}

function decode(view, a, b, q) {
  const bd = new Builder();
  const t = view.text;
  for (let i = a; i < b; ) {
    let m;
    if (t[i] === "\\" && (m = /^\\([0-9a-f]{1,6})\s?/i.exec(t.slice(i, i + 8)))) {
      const cp = parseInt(m[1], 16);
      bd.push(view, i, i + m[0].length, cp <= 0x10ffff && cp > 0 ? String.fromCodePoint(cp) : "\ufffd");
      i += m[0].length;
    } else if (t[i] === "\\" && i + 1 < b) {
      bd.push(view, i, i + 2, t[i + 1]);
      i += 2;
    } else bd.push(view, i, i + 1, t[i++]);
  }
  return bd.done((x) => view.enc(x.replace(/[\\\n]/g, (c) => CSS_ESC[c] || "\\" + c).replaceAll(q, "\\" + q)));
}
