// PNG 안의 캐릭터 카드(tEXt/iTXt/zTXt의 chara, ccv3)를 읽고 다시 넣는다. 그림 데이터는 그대로 둔다.
const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPng = (b) => SIG.every((x, i) => b[i] === x);

const TABLE = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunks(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  for (let i = 8; i + 12 <= b.length; ) {
    const n = dv.getUint32(i);
    if (i + 12 + n > b.length) break;
    out.push({ type: String.fromCharCode(...b.subarray(i + 4, i + 8)), data: b.subarray(i + 8, i + 8 + n), raw: b.subarray(i, i + 12 + n) });
    i += 12 + n;
  }
  return out;
}

async function inflate(data) {
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

const latin = (b) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};

async function readText(c) {
  const z = c.data.indexOf(0);
  if (z < 1) return null;
  const key = latin(c.data.subarray(0, z));
  if (c.type === "tEXt") return [key, latin(c.data.subarray(z + 1))];
  if (c.type === "zTXt") return [key, latin(await inflate(c.data.subarray(z + 2)))];
  const packed = c.data[z + 1];
  const lang = c.data.indexOf(0, z + 3);
  const body = c.data.subarray(c.data.indexOf(0, lang + 1) + 1);
  return [key, latin(packed ? await inflate(body) : body)];
}

const b64read = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
const b64write = (s) => btoa(latin(new TextEncoder().encode(s)));

/** {chara?: 객체, ccv3?: 객체} */
export async function readCard(bytes) {
  const out = {};
  for (const c of chunks(bytes)) {
    if (!/^(tEXt|iTXt|zTXt)$/.test(c.type)) continue;
    const kv = await readText(c);
    const key = kv?.[0].toLowerCase();
    if (key === "chara" || key === "ccv3") out[key] = JSON.parse(b64read(kv[1]));
  }
  return out;
}

/** cards: {chara?, ccv3?} 를 새로 넣은 PNG */
export async function writeCard(bytes, cards) {
  const parts = [bytes.subarray(0, 8)];
  const add = (key, obj) => {
    const body = new TextEncoder().encode("tEXt" + key + "\0" + b64write(JSON.stringify(obj)));
    const chunk = new Uint8Array(body.length + 8);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, body.length - 4);
    chunk.set(body, 4);
    dv.setUint32(body.length + 4, crc(body));
    parts.push(chunk);
  };
  for (const c of chunks(bytes)) {
    if (/^(tEXt|iTXt|zTXt)$/.test(c.type)) {
      const key = (await readText(c))?.[0].toLowerCase();
      if (key in cards) continue;
    }
    if (c.type === "IEND") for (const k in cards) add(k, cards[k]);
    parts.push(c.raw);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
