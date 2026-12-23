// 카드가 다른 사이트에서 불러오는 그림의 주소를 찾고 바꾼다.

const URL_RE = /https?:\/\/[^\s"'`<>()\\{}|^]+/g;
const FILE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:[?#][^\s]*)?$/i;
const OTHER = /\.(?:css|m?js|json|html?|woff2?|ttf|otf|eot|mp3|mp4)(?:[?#]|$)|\/css2?\?/i;
const BEFORE = /(?:<img\b[^<>]*\bsrc\s*=\s*\\?["']?|url\(\s*\\?["']?|!\[[^\]\n]*\]\()$/i;

const clean = (u) => u.replace(/&(?:quot|#39|lt|gt);.*$/i, "").replace(/[.,;:!]+$/, "");
const find = (text) =>
  [...text.matchAll(URL_RE)].map((m) => ({ a: m.index, url: clean(m[0]) })).filter(({ a, url }) => FILE.test(url) || (!OTHER.test(url) && BEFORE.test(text.slice(Math.max(0, a - 300), a))));

/** [{ url, count, where: [칸 이름] }] */
export function listImages(doc) {
  const out = new Map();
  for (const f of doc.fields)
    for (const { url } of find(f.text)) {
      const x = out.get(url) || out.set(url, { url, count: 0, where: new Set() }).get(url);
      x.count++;
      x.where.add(f.label);
    }
  return [...out.values()].map((x) => ({ ...x, where: [...x.where] }));
}

/**
 * 사용자가 적은 새 주소를 카드에 넣을 꼴로 다듬는다.
 * 실리태번의 user\images 폴더에 있는 파일 경로를 그대로 붙여넣어도 된다. 쓸 수 없으면 { error }.
 */
export function imageAddress(s) {
  s = String(s || "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!s) return { url: "" };
  let url = s;
  if (!/^https?:\/\//i.test(s)) {
    const m = /(?:^|[\\/])(user[\\/]images|backgrounds)[\\/](.+)$/i.exec(s);
    if (!m) return { error: /^[a-z]:|^file:/i.test(s) ? "실리태번의 user\\images 폴더 안에 있는 그림만 쓸 수 있어요. 그림을 그 폴더로 옮긴 뒤 다시 적어 주세요." : "https:// 로 시작하는 주소나 user\\images 폴더의 그림 경로를 적어 주세요." };
    url = `/${m[1].toLowerCase()}/${m[2]}`.replace(/\\/g, "/").replace(/%(?![\da-f]{2})/gi, "%25").replace(/[#?]/g, encodeURIComponent);
  }
  // 따옴표, 괄호, $ 는 코드나 정규식 바꾸기를 깨뜨린다
  return { url: url.replace(/[\s"'`<>()\\{}|^$]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")) };
}

/** map: Map(원래 주소 -> 새 주소). 그림 주소 말고는 한 글자도 바꾸지 않는다. */
export function swapImages(text, map) {
  if (!map.size) return text;
  let out = "";
  let at = 0;
  for (const { a, url } of find(text)) {
    if (!map.has(url)) continue;
    out += text.slice(at, a) + map.get(url);
    at = a + url.length;
  }
  return out + text.slice(at);
}
