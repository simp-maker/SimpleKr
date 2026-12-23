import { hasSrc, hasTerm, SRC } from "../core/cjk.js";
import { check, tidy } from "./check.js";
import { safeName } from "../core/project.js";
import { glossaryPrompt, namePrompt, polish as polishPrompt, systemPrompt } from "./prompts.js";
import { ApiError, chat } from "./providers.js";

const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties) });
const SCHEMA = obj({ t: { type: "array", items: obj({ i: { type: "integer" }, k: { type: "string" } }) } });
const TERM_SCHEMA = obj({ t: { type: "array", items: obj({ src: { type: "string" }, to: { type: "string" }, note: { type: "string" } }) } });

/** 답에서 JSON을 꺼낸다. 코드 울타리나 앞뒤 말이 붙어도 견딘다. */
export function readJson(text) {
  const s = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  for (const [a, b] of [["{", "}"], ["[", "]"]]) {
    const i = s.indexOf(a);
    const j = s.lastIndexOf(b);
    if (i < 0 || j <= i) continue;
    try {
      const v = JSON.parse(s.slice(i, j + 1));
      return Array.isArray(v) ? v : v.t || v.items || v.translations || [];
    } catch {}
  }
  throw new ApiError("답이 약속한 모양(JSON)이 아니에요.", { split: true });
}

const where = (f) => [f.section, f.label, f.part].filter(Boolean).join(" > ").slice(0, 80);

/** 같은 글은 한 번만 묻는다. 돌려주는 값: 대표 단위 목록(원문 순서) */
export function pending(units, has) {
  const seen = new Set();
  return units.filter((u) => !u.locked && !has(u) && !seen.has(u.key) && seen.add(u.key));
}

export function makeBatches(list, { maxChars = 2400, maxItems = 40 } = {}) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const u of list) {
    if (cur.length && (size + u.src.length > maxChars || cur.length >= maxItems)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(u);
    size += u.src.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 묶음 하나를 요청 글로 만든다 */
export function buildRequest(batch, ctx, extra = {}) {
  const groups = [];
  batch.forEach((u, n) => {
    let g = groups.at(-1);
    if (!g || g.f !== u.field) {
      groups.push((g = { f: u.field, where: where(u.field), items: [] }));
      const at = ctx.order.get(u);
      const before = [];
      for (let i = at - 1; i >= 0 && before.length < 3 && ctx.units[i].field === u.field; i--) if (!ctx.units[i].locked) before.unshift(ctx.units[i].src.slice(0, 200));
      if (before.length && /story|prompt/.test(u.kind)) g.before = before;
    }
    const ph = u.tokens.filter((k) => !k.name);
    g.items.push({
      i: n + 1,
      kind: u.kind,
      src: u.src,
      ...(ph.length && { ph: Object.fromEntries(ph.map((k) => [k.tok, k.hint])) }),
      ...(extra.draft && { draft: extra.draft(u) }),
      ...(extra.hint?.(u) && { fix: extra.hint(u) }),
    });
  });
  const all = batch.map((u) => u.src).join("\n");
  const glossary = ctx.glossary.filter(([from, to]) => from && to && hasTerm(all, from));
  return JSON.stringify({ card: ctx.card, ...(glossary.length && { glossary: Object.fromEntries(glossary) }), groups: groups.map(({ f, ...g }) => g) });
}

/** 답을 검사해서 { ok: [[u, t, warn]], bad: [[u, check결과]] } */
export function readAnswer(batch, rows, target) {
  const byI = new Map(rows.filter((r) => r && typeof r === "object").map((r) => [Number(r.i), r.k ?? r.ko]));
  const ok = [];
  const bad = [];
  batch.forEach((u, n) => {
    const raw = byI.get(n + 1);
    if (typeof raw !== "string") return bad.push([u, { error: "답에서 빠짐", hint: "this item was missing" }]);
    const t = tidy(raw, u.src);
    const c = check(u, t, target);
    if (c.error) bad.push([u, c]);
    else ok.push([u, t, c.warn]);
  });
  return { ok, bad };
}

const sleep = (ms, signal) =>
  new Promise((ok, no) => {
    const stop = () => no(new DOMException("중단", "AbortError"));
    if (signal.aborted) return stop();
    const id = setTimeout(ok, ms);
    signal.addEventListener("abort", () => (clearTimeout(id), stop()), { once: true });
  });

async function ask(set, req, onWait) {
  for (let n = 0; ; n++) {
    try {
      return await chat(set, req);
    } catch (e) {
      if (!e.retry || n >= 4) throw e;
      const ms = e.wait || 2000 * 2 ** n;
      onWait?.(e, ms);
      await sleep(ms + Math.random() * 500, req.signal);
    }
  }
}

/**
 * 번역 실행. on.done(u, 번역, 경고), on.fail(u, 이유), on.progress(끝난 수, 전체), on.wait
 * 검사에 걸린 문장만 이유를 붙여 다시 묻고, 그래도 안 되면 원문으로 남긴다.
 */
export async function translate(set, ctx, list, on, signal, polish = null) {
  const system = systemPrompt(set) + (polish ? polishPrompt(set) : "");
  const queue = makeBatches(list, { maxChars: set.batch || { zh: 2400, ko: 3600, en: 6000 }[SRC] }).map((units) => ({ units, tries: 0 }));
  const total = list.length;
  let done = 0;
  let fatal = null;
  const finish = (u, fn, ...a) => {
    done++;
    fn(u, ...a);
    on.progress(done, total);
  };
  const giveUp = (job, why) => job.units.forEach((u) => finish(u, on.fail, why));
  const hints = new Map();

  const work = async () => {
    while (queue.length && !fatal && !signal.aborted) {
      const job = queue.shift();
      const user = buildRequest(job.units, ctx, { draft: polish, hint: (u) => hints.get(u) });
      try {
        const { ok, bad } = readAnswer(job.units, readJson(await ask(set, { system, user, schema: SCHEMA, signal }, on.wait)), set.target);
        for (const [u, t, warn] of ok) finish(u, on.done, t, warn);
        if (!bad.length) continue;
        if (job.tries < 2) {
          for (const [u, c] of bad) hints.set(u, c.hint);
          const units = bad.map((x) => x[0]);
          queue.unshift(...makeBatches(units, { maxItems: job.tries ? 1 : 8 }).map((x) => ({ units: x, tries: job.tries + 1 })));
        } else for (const [u, c] of bad) finish(u, on.fail, c.error);
      } catch (e) {
        if (e.name === "AbortError") return;
        if (e.fatal) {
          fatal = e;
          return;
        }
        if (e.split && job.units.length > 1) {
          const mid = job.units.length >> 1;
          queue.unshift({ ...job, units: job.units.slice(0, mid) }, { ...job, units: job.units.slice(mid) });
        } else giveUp(job, e.message);
      }
    }
  };
  // 한 일꾼이 끝난 뒤에도 다른 일꾼이 다시 나눈 묶음을 넣을 수 있어서, 남은 일이 없을 때까지 돈다
  while (queue.length && !fatal && !signal.aborted) await Promise.all(Array.from({ length: Math.max(1, set.parallel || 3) }, work));
  if (fatal) throw fatal;
}

/** 용어 후보: 키워드, 이름, 코드 이름, 자주 나오는 말 */
export function termCandidates(doc, units, reg) {
  const out = new Set();
  const long = SRC === "zh" ? 1 : 2; // 같은 뜻이라도 한국어와 영어는 글자 수가 많다
  if (doc.title && hasSrc(doc.title)) out.add(doc.title);
  for (const u of units) if (/^(key|name)$/.test(u.kind) && u.src.length <= 16 * long) out.add(u.src);
  if (SRC !== "en") for (const n of reg.names.keys()) if (n.length >= 2 && n.length <= 8 * long && !/[.[\]/<{]/.test(n)) out.add(n);
  for (const u of units) if (u.kind === "title" && u.src.length <= 12 * long) out.add(u.src.replace(/⟦\d+⟧/g, "").trim());
  return [...out].filter(Boolean).slice(0, 250);
}

export async function extractTerms(set, doc, units, reg, signal) {
  let excerpt = "";
  const long = SRC === "zh" ? 1 : 2;
  for (const u of units) {
    if (u.locked || !/story|prompt/.test(u.kind)) continue;
    excerpt += u.src + "\n";
    if (excerpt.length > 12000 * long) break;
  }
  const user = JSON.stringify({ card: doc.title || doc.name, candidates: termCandidates(doc, units, reg), excerpt });
  const rows = readJson(await ask(set, { system: glossaryPrompt(set), user, schema: TERM_SCHEMA, signal }));
  return rows.filter((r) => r?.src && r?.to && hasSrc(r.src) && (SRC === "en" ? /[가-힣]/.test(r.to) : !hasSrc(r.to))).map((r) => [String(r.src).trim(), String(r.to).trim(), String(r.note || "").trim()]);
}

const TRY = { zh: "连接成功，可以开始翻译了", ko: "연결됐어요. 이제 번역을 시작할 수 있어요", en: "Connected. You can start translating now" };
/** 연결 시험: 짧은 문장 하나를 번역해 본다 */
export async function tryOut(set) {
  const user = JSON.stringify({ card: "연결 시험", groups: [{ where: "ui", items: [{ i: 1, kind: "ui", src: TRY[SRC] }] }] });
  return String(readJson(await chat(set, { system: systemPrompt(set), user, schema: SCHEMA }))[0]?.k || "");
}

// ── 코드 이름 ──
/** 이름 묶음의 요청 글. batch: [{ name, why, where }] */
export function nameRequest(batch, ctx, taken) {
  const all = batch.map((w) => w.name).join("\n");
  const glossary = ctx.glossary.filter(([from, to]) => from && to && hasTerm(all, from));
  return JSON.stringify({
    card: ctx.card,
    ...(glossary.length && { glossary: Object.fromEntries(glossary) }),
    ...(taken.length && { taken }),
    items: batch.map((w, n) => ({ i: n + 1, src: w.name, use: `${w.why}${w.where.size ? ` (${[...w.where].slice(0, 2).join(", ")})` : ""}` })),
  });
}

/** 답을 이름 -> 번역으로. 쓸 수 없는 답은 버린다. */
export function readNames(batch, rows, taken) {
  const used = new Set(taken);
  const out = new Map();
  for (const r of rows) {
    const w = batch[Number(r?.i) - 1];
    const t = safeName(r?.k, w?.why, w?.name);
    if (!w || out.has(w.name) || !t || hasSrc(t) || /^\d/.test(t) || used.has(t)) continue;
    used.add(t);
    out.set(w.name, t);
  }
  return out;
}

/** 이름들을 번역한다. 겹치거나 못 쓰는 것은 한 번 더 묻는다. */
export async function translateNames(set, ctx, list, taken, signal, onWait) {
  const got = new Map();
  for (let round = 0; round < 2; round++) {
    const left = list.filter((w) => !got.has(w.name));
    for (let i = 0; i < left.length; i += 80) {
      const batch = left.slice(i, i + 80);
      const now = [...taken, ...got.values()];
      const rows = readJson(await ask(set, { system: namePrompt(set), user: nameRequest(batch, ctx, now), schema: SCHEMA, signal }, onWait));
      for (const [n, t] of readNames(batch, rows, now)) got.set(n, t);
    }
  }
  return got;
}
