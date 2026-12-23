// 번역문을 원문에 끼워 넣는다. 단위 밖의 글자는 한 글자도 바뀌지 않는다.

/** units: 번역이 있는 단위만. get(unit) -> 번역문(토큰 포함) */
export function render(src, units, get) {
  const list = units
    .map((u) => ({ u, t: get(u) }))
    .filter((x) => x.t != null)
    .sort((a, b) => a.u.rs - b.u.rs || b.u.re - a.u.re);

  const range = (from, to, items) => {
    let out = "";
    let at = from;
    for (let i = 0; i < items.length; ) {
      const { u, t } = items[i];
      let j = i + 1;
      while (j < items.length && items[j].u.rs < u.re) j++;
      if (u.rs >= at && u.re <= to) {
        out += src.slice(at, u.rs) + unit(u, t, items.slice(i + 1, j));
        at = u.re;
      }
      i = j;
    }
    return out + src.slice(at, to);
  };

  const unit = (u, t, inner) => {
    if (!u.tokens.length) return wrap(u, u.enc(t));
    const byTok = new Map(u.tokens.map((k) => [k.tok, k]));
    const re = new RegExp(`(${[...byTok.keys()].map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
    const out = t.split(re).map((part) => {
      const k = byTok.get(part);
      return k ? range(k.rs, k.re, inner.filter((x) => x.u.rs >= k.rs && x.u.re <= k.re)) : part && u.enc(part);
    });
    return wrap(u, out.join(""));
  };
  const wrap = (u, s) => (u.wrap ? u.wrap(s) : s);

  return range(0, src.length, list);
}
