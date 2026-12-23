import { hasSrc, SRC, termSource } from "../core/cjk.js";
import { check, tidy } from "./check.js";
import { bearer, readAccount } from "./google-auth.js";
import { ApiError } from "./providers.js";

// 기계번역. 코드 자리와 용어집 낱말은 번역기가 건드리지 못하게 감싸서 보내고, 돌아온 글을 AI 번역과 똑같이 검사한다.

export const ENGINES = {
  google: "구글 번역 (Cloud Translation API)",
  azure: "마이크로소프트 번역기 (Azure)",
  browser: "크롬·엣지 내장 번역기 (키 없이 무료)",
  paste: "번역 사이트에 붙여넣기 (파파고, DeepL 등)",
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unesc = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(lt|gt|quot|apos|nbsp|amp);/g, (_, n) => ({ lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&" })[n]);

/** 받침에 맞는 조사. 앞말이 한글로 끝날 때만 고친다. */
const PAIRS = [["은", "는"], ["이", "가"], ["을", "를"], ["과", "와"], ["으로", "로"]];
export function josa(word, particle) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return particle;
  const jong = code % 28;
  for (const [a, b] of PAIRS) if (particle === a || particle === b) return jong && !(a === "으로" && jong === 8) ? a : b;
  return particle;
}

/**
 * 보낼 글과, 돌아온 글을 원래 모양으로 되돌리는 함수.
 * 코드 자리와 {{user}} 는 ⟦번호⟧ 로, 용어집 낱말은 번역된 말로 미리 바꿔 넣는다.
 */
export function wrap(u, terms, target, html) {
  const slots = [];
  const keep = (s) => (html ? `<span translate="no" class="notranslate">${esc(s)}</span>` : s);
  const parts = new Map(u.tokens.map((k) => [k.tok, k]));
  const words = terms.filter(([from, to]) => from && to && from.length > 1).sort((a, b) => b[0].length - a[0].length);
  const alt = [...[...parts.keys()].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), ...words.map((w) => termSource(w[0]))];
  const fold = (s) => (SRC === "en" ? s.toLowerCase() : s);
  const dict = new Map(words.map(([from, to]) => [fold(from), to]));
  const used = new Set();
  const pieces = alt.length ? u.src.split(new RegExp(`(${alt.join("|")})`, SRC === "en" ? "i" : "")) : [u.src];
  const text = pieces
    .map((p) => {
      if (parts.has(p)) {
        slots.push(p);
        return keep(`⟦${slots.length}⟧`);
      }
      const to = dict.get(fold(p));
      if (to) {
        used.add(to);
        return keep(to);
      }
      return html ? esc(p) : p;
    })
    .join("");
  const back = (t) => {
    if (html) t = unesc(t.replace(/<\/?span\b[^>]*>/gi, "").replace(/<\/?(?:b|i|br)\s*\/?>/gi, ""));
    t = t.replace(/\s*[⟦〚【［[]\s*(\d{1,3})\s*[⟧〛】］\]]/g, (m, n) => (slots[n - 1] === undefined ? m : (/^\s/.test(m) ? " " : "") + slots[n - 1]));
    if (target === "ko")
      for (const w of used) t = t.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}) ?(은|는|이|가|을|를|과|와|으로|로|의|에게|에서|에|도|만)(?=[\\s.,!?:;)”"']|$)`, "g"), (_, a, p) => a + josa(a, p));
    return tidy(t, u.src);
  };
  return { text, back };
}

async function post(url, headers, body, signal, help) {
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("번역 서버에 연결하지 못했어요.", { retry: true });
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  const msg = data?.error?.message || res.statusText;
  const again = res.status === 429 || res.status >= 500;
  throw new ApiError(`${help(res.status, msg)} (${res.status}: ${String(msg).slice(0, 250)})`.trim(), { retry: again, fatal: !again, wait: +(res.headers.get("retry-after") || 0) * 1000 });
}

/** 번역기마다 { html, items, chars, run(글 목록, signal) } */
async function engine(s, target, onDownload) {
  if (s.engine === "google") {
    const account = readAccount(s.key);
    return {
      html: true,
      items: 100,
      chars: 4500,
      run: async (texts, signal) => {
        const auth = account ? { Authorization: `Bearer ${await bearer(account, ApiError)}`, "x-goog-user-project": account.project_id } : { "x-goog-api-key": s.key };
        const data = await post("https://translation.googleapis.com/language/translate/v2", auth, { q: texts, source: SRC === "zh" ? "zh-CN" : SRC, target, format: "html" }, signal, (st, m) =>
          /has not been used|disabled|SERVICE_DISABLED/i.test(m) ? "이 프로젝트에서 번역 API가 꺼져 있어요. 구글 클라우드 콘솔에서 Cloud Translation API를 켜 주세요." : st === 400 && /key not valid/i.test(m) ? "번역 API 키가 맞지 않아요." : st === 403 ? "이 키나 서비스 계정에 번역 권한이 없어요. 서비스 계정이라면 'Cloud Translation API 사용자' 역할을 주세요." : "",
        );
        return data.data.translations.map((t) => t.translatedText);
      },
    };
  }
  if (s.engine === "azure")
    return {
      html: true,
      items: 200,
      chars: 9000,
      run: async (texts, signal) => {
        const region = s.region.trim();
        const data = await post(`https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=${SRC === "zh" ? "zh-Hans" : SRC}&to=${target}&textType=html`, { "Ocp-Apim-Subscription-Key": s.key, ...(region && region !== "global" && { "Ocp-Apim-Subscription-Region": region }) }, texts.map((Text) => ({ Text })), signal, (st) => (st === 401 ? "애저 키나 지역이 맞지 않아요. 키 화면에 적힌 지역(예: koreacentral)을 그대로 넣어 주세요." : st === 403 ? "이번 달 무료 한도를 다 썼을 수 있어요." : ""));
        return data.map((d) => d.translations[0].text);
      },
    };
  // 브라우저 내장 번역기: 지원하지 않는 환경에서는 답 없이 멈추기도 해서 시간을 정해 두고 기다린다
  const no = new ApiError("이 브라우저에서는 내장 번역기를 쓸 수 없어요. 컴퓨터의 최신 크롬이나 엣지에서 열어 주세요.", { fatal: true });
  if (!("Translator" in globalThis)) throw no;
  const pair = { sourceLanguage: SRC, targetLanguage: target };
  const within = (job, ms) => Promise.race([job, new Promise((_, fail) => setTimeout(fail, ms, no))]);
  const state = await within(Translator.availability(pair), 4000);
  if (state === "unavailable") throw no;
  let beat = Date.now();
  const job = Translator.create({
    ...pair,
    monitor: (m) => m.addEventListener("downloadprogress", (e) => ((beat = Date.now()), onDownload?.(e.loaded))),
  });
  const watch = new Promise((_, fail) => {
    const id = setInterval(() => Date.now() - beat > 90000 && (clearInterval(id), fail(no)), 3000);
    job.finally(() => clearInterval(id)).catch(() => {});
  });
  const tr = await Promise.race([job, watch]);
  return {
    html: false,
    items: 1,
    chars: 1,
    run: async (texts) => {
      const out = [];
      for (const t of texts) out.push(await tr.translate(t));
      return out;
    },
  };
}

/** 코드 자리에서 문장을 끊어 따로 번역한 뒤 이어 붙인다 (자리 표시를 잃어버렸을 때) */
async function piecewise(u, run) {
  const toks = u.tokens.map((k) => k.tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = u.src.split(new RegExp(`(${toks.join("|")})`));
  const at = parts.map((p, i) => i).filter((i) => hasSrc(parts[i]));
  const got = await run(at.map((i) => parts[i]));
  at.forEach((i, k) => (parts[i] = parts[i].replace(/^(\s*)[\s\S]*?(\s*)$/, (_, a, b) => a + tidy(got[k], parts[i]) + b)));
  return parts.join("");
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * 단위 목록을 기계번역한다. on.done(u, 번역, 경고), on.fail(u, 이유), on.progress(n, 전체), on.wait, on.download
 */
export async function machineTranslate(s, terms, target, list, on, signal) {
  const e = await engine(s, target, on.download);
  const run = async (texts) => {
    for (let n = 0; ; n++) {
      try {
        return await e.run(texts, signal);
      } catch (err) {
        if (!err.retry || n >= 4 || signal.aborted) throw err;
        const ms = err.wait || 2000 * 2 ** n;
        on.wait?.(err, ms);
        await sleep(ms);
      }
    }
  };
  let done = 0;
  for (let i = 0; i < list.length && !signal.aborted; ) {
    const batch = [];
    for (let size = 0; i < list.length && batch.length < e.items && (!batch.length || size + list[i].src.length < e.chars); i++) {
      batch.push({ u: list[i], ...wrap(list[i], terms, target, e.html) });
      size += list[i].src.length;
    }
    const got = await run(batch.map((b) => b.text));
    for (const [k, b] of batch.entries()) {
      if (signal.aborted) return;
      let t = b.back(got[k] ?? "");
      let c = check(b.u, t, target);
      if (c.error && b.u.tokens.length && t) {
        t = await piecewise(b.u, (x) => run(e.html ? x.map(esc) : x).then((r) => (e.html ? r.map(unesc) : r)));
        c = check(b.u, t, target);
        if (!c.error) c = { warn: "저장해도 돼요. 기계번역이 문장을 끊어 번역해서 어순이 어색할 수 있어요. 직접 고칠 때 ⟦1⟧ 같은 표시는 지우지 마세요" };
      }
      done++;
      if (c.error) on.fail(b.u, `기계번역: ${c.error}`);
      else on.done(b.u, t, c.warn);
      on.progress(done, list.length);
    }
  }
}

// ── 번역 사이트에 붙여넣기 ──
/** [번호] 를 붙인 글. 한 묶음은 번역 사이트의 글자 수 제한보다 작게 */
export function sheet(list, terms, target, max = 4500) {
  const batch = [];
  let size = 0;
  for (const u of list) {
    const w = wrap(u, terms, target, false);
    const n = w.text.length + 8;
    if (batch.length && size + n > max) break;
    batch.push({ u, ...w });
    size += n;
  }
  return { batch, text: batch.map((b, i) => `[${i + 1}] ${b.text}`).join("\n") };
}

/** 붙여넣은 답을 읽는다. 번호가 살아 있으면 번호로, 줄 수가 같으면 순서로 맞춘다. */
export function readSheet(batch, text, target) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = new Map();
  let last = 0;
  for (const l of lines) {
    const m = /^[[［【(（]\s*(\d{1,4})\s*[\]］】)）]\s*(.*)$/.exec(l);
    if (m && +m[1] === last + 1) rows.set((last = +m[1]), m[2]);
    else if (m && +m[1] > last && +m[1] <= batch.length) rows.set((last = +m[1]), m[2]);
    else if (last) rows.set(last, `${rows.get(last)} ${l}`);
  }
  if (rows.size < batch.length / 2 && lines.length === batch.length) lines.forEach((l, i) => rows.set(i + 1, l.replace(/^[[［(]?\d{1,4}[\]］).]\s+/, "")));
  const ok = [];
  const bad = [];
  batch.forEach((b, i) => {
    const t = rows.has(i + 1) ? b.back(rows.get(i + 1)) : "";
    const c = t ? check(b.u, t, target) : { error: "답에서 빠짐" };
    c.error ? bad.push([b.u, c]) : ok.push([b.u, t, c.warn]);
  });
  return { ok, bad };
}
