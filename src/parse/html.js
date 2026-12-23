import { EXTRA, perSource, SRC } from "../core/cjk.js";

// 원문 위치를 지키는 HTML 토크나이저. 카드의 HTML은 조각나 있고 매크로가 섞여 있어서
// 트리를 만들지 않고 토큰만 정확히 나눈다.
export const INLINE = new Set("a abbr b bdi bdo big cite code del dfn em font i ins kbd label mark q rp rt ruby s samp small span strike strong sub sup time tt u var".split(" "));
export const KNOWN = new Set([
  ...INLINE,
  ..."address article aside audio blockquote body br button canvas caption center col colgroup dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html iframe img input legend li link main menu meta nav noscript object ol optgroup option output p path picture pre progress script section select source style summary svg g circle rect line polygon table tbody td template text textarea tfoot th thead title tr ul video wbr".split(" "),
]);
const RAW = new Set(["script", "style", "textarea", "title"]);
const NAME = perSource(() => new RegExp(`^[A-Za-z${EXTRA}\\ua840][\\w:.\\-${EXTRA}\\ua840]*`));
const odd = perSource(() => new RegExp(`[${EXTRA}]`));

/** isTag(name): 로마자가 아닌 이름의 태그를 태그로 볼지 */
export function tokenize(t, isTag) {
  const out = [];
  let from = 0;
  let i = 0;
  const flush = (to) => {
    if (to > from) out.push({ type: "text", a: from, b: to });
  };
  while ((i = t.indexOf("<", i)) !== -1) {
    if (t.startsWith("<!--", i)) {
      let j = t.indexOf("-->", i + 4);
      const inner = j === -1 ? t.length : j;
      j = j === -1 ? t.length : j + 3;
      flush(i);
      out.push({ type: "comment", a: i, b: j, ia: i + 4, ib: inner });
      from = i = j;
      continue;
    }
    if (/^<![a-z]/i.test(t.slice(i, i + 3))) {
      const j = t.indexOf(">", i);
      if (j === -1) break;
      flush(i);
      out.push({ type: "doctype", a: i, b: j + 1 });
      from = i = j + 1;
      continue;
    }
    const close = t[i + 1] === "/";
    const m = NAME().exec(t.slice(i + (close ? 2 : 1), i + 60));
    if (!m || (SRC !== "en" && odd().test(m[0]) && !isTag(m[0]))) {
      i++;
      continue;
    }
    const tok = attrs(t, i + (close ? 2 : 1) + m[0].length);
    if (!tok) {
      i++;
      continue;
    }
    const name = m[0].toLowerCase();
    flush(i);
    const tag = { type: close ? "close" : "open", a: i, b: tok.end, name, attrs: tok.attrs, self: tok.self };
    out.push(tag);
    from = i = tok.end;
    if (!close && !tok.self && RAW.has(name)) {
      const re = new RegExp(`</${name}[\\s>/]`, "gi");
      re.lastIndex = i;
      const hit = re.exec(t);
      const end = hit ? hit.index : t.length;
      if (hit || name === "script" || name === "style") {
        out.push({ type: "raw", a: i, b: end, name, tag });
        from = i = end;
      }
    }
  }
  flush(t.length);
  return out;
}

function attrs(t, i) {
  const list = [];
  for (;;) {
    while (i < t.length && /[\s/]/.test(t[i])) i++;
    if (i >= t.length) return null;
    if (t[i] === ">") return { attrs: list, end: i + 1, self: t[i - 1] === "/" };
    if (t[i] === "<") return null;
    const na = i;
    while (i < t.length && !/[\s=>]/.test(t[i]) && !(t[i] === "/" && t[i + 1] === ">")) i++;
    const at = { name: t.slice(na, i).toLowerCase(), na, nb: i, va: -1, vb: -1, q: "" };
    let k = i;
    while (/\s/.test(t[k] || "")) k++;
    if (t[k] === "=") {
      k++;
      while (/\s/.test(t[k] || "")) k++;
      if (t[k] === '"' || t[k] === "'") {
        const j = t.indexOf(t[k], k + 1);
        if (j === -1) return null;
        Object.assign(at, { q: t[k], va: k + 1, vb: j });
        i = j + 1;
      } else {
        at.va = k;
        while (k < t.length && !/[\s>]/.test(t[k])) k++;
        at.vb = i = k;
      }
    }
    if (i === na) return null;
    list.push(at);
  }
}

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
export const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]\w{1,11}));/gi;
export function entity(m) {
  const cp = m[1] ? +m[1] : m[2] ? parseInt(m[2], 16) : 0;
  return cp ? (cp <= 0x10ffff ? String.fromCodePoint(cp) : null) : (NAMED[m[3]] ?? null);
}
