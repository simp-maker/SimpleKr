// 번역 기억: 한 번 번역한 문장은 브라우저에 남겨 두고 다시 쓴다. 창을 닫거나 중단해도 이어서 할 수 있다.
let db;
const mem = new Map();
const open = () =>
  (db ??= new Promise((ok) => {
    try {
      const r = indexedDB.open("simplekr", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("tm");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch {
      ok(null);
    }
  }));

async function tx(mode, fn) {
  const d = await open();
  if (!d) return;
  await new Promise((ok) => {
    const t = d.transaction("tm", mode);
    fn(t.objectStore("tm"));
    t.oncomplete = t.onerror = t.onabort = () => ok();
  });
}

export async function recall(keys) {
  const out = new Map();
  for (const k of keys) if (mem.has(k)) out.set(k, mem.get(k));
  await tx("readonly", (s) => {
    for (const k of keys) {
      const r = s.get(k);
      r.onsuccess = () => r.result && out.set(k, r.result);
    }
  });
  return out;
}
export async function remember(entries) {
  for (const [k, v] of entries) mem.set(k, v);
  await tx("readwrite", (s) => {
    for (const [k, v] of entries) s.put(v, k);
  });
}
export async function forget(keys) {
  for (const k of keys) mem.delete(k);
  await tx("readwrite", (s) => {
    for (const k of keys) s.delete(k);
  });
}

/** API 키: '이 브라우저에 기억하기'를 끄면 창을 닫을 때 지워진다 */
export const secret = {
  get(k) {
    try {
      return sessionStorage.getItem(k) ?? localStorage.getItem(k) ?? "";
    } catch {
      return "";
    }
  },
  set(k, v, remember) {
    try {
      (remember ? localStorage : sessionStorage).setItem(k, v);
      (remember ? sessionStorage : localStorage).removeItem(k);
    } catch {}
  },
};

export const local = {
  get(k, d = "") {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
