import { bearer, readAccount } from "./google-auth.js";

// API 부르기. 제공자마다 다른 요청 모양과 오류를 같은 꼴로 맞춘다.

export class ApiError extends Error {
  constructor(message, { retry = false, fatal = false, split = false, wait = 0, status = 0, raw = "" } = {}) {
    super(message);
    Object.assign(this, { retry, fatal, split, wait, status, raw });
  }
}

export const PROVIDERS = {
  gemini: { name: "Google Gemini (AI Studio 키)", keyName: "geminiApiKey" },
  vertex: { name: "Google Vertex AI (버텍스)", keyName: "vertexCredential" },
  openai: { name: "OpenAI", keyName: "openaiApiKey", base: "https://api.openai.com/v1" },
  compat: { name: "OpenAI 호환 (OpenRouter, DeepSeek, 프록시 등)", keyName: "compatApiKey" },
};
export const isGoogle = (p) => p === "gemini" || p === "vertex";

/** 목록을 못 불러와도 고를 수 있게 두는 이름들 (2026년 12월 공식 문서 기준, 새것부터) */
export const KNOWN_GEMINI = ["gemini-helium", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-argon", "gemini-3.8-flash"];

// ── 구글 모델마다 다른 규칙 ──
/** 제미니 4부터: 온도는 무시되고 thinking_budget, 반복 억제, 후보 수는 400 오류. 이름에서 숫자가 빠진 새 모델도 여기 넣는다. */
const isNew = (m) => !/^gemini-[0-3](\.|-|$)/.test(m);
const hasLevel = (m) => isNew(m) || /^gemini-3(\.|-)/.test(m);
const hasXhigh = (m) => /helium|neon|hydrogen/.test(m) || (isNew(m) && !/argon|carbon/.test(m));

export function thinkingLevels(model) {
  if (!hasLevel(model)) return [];
  return hasXhigh(model) ? ["LOW", "MEDIUM", "HIGH", "XHIGH"] : ["LOW", "MEDIUM", "HIGH"];
}

/** 서버가 싫다고 한 옵션은 이 창을 닫을 때까지 그 모델에 다시 보내지 않는다 */
const refused = new Map();
const refusals = (s) => refused.get(s.provider + s.model) || refused.set(s.provider + s.model, new Set()).get(s.provider + s.model);

export function geminiBody(s, { system, user, schema }) {
  const no = refusals(s);
  const model = s.model;
  const cfg = {};
  if (!no.has("schema")) Object.assign(cfg, { responseMimeType: "application/json", responseSchema: upper(schema) });
  if (!isNew(model) && s.temperature !== "" && s.temperature != null && !no.has("temperature")) cfg.temperature = +s.temperature;
  const levels = thinkingLevels(model);
  if (levels.length && s.thinking && !no.has("thinking")) cfg.thinkingConfig = { thinkingLevel: levels.includes(s.thinking) ? s.thinking : levels.at(-1) };
  const parts = [{ text: user }];
  if (s.tail?.trim()) parts.push({ text: s.tail.trim() });
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts }],
    ...(Object.keys(cfg).length && { generationConfig: cfg }),
  };
}

/** 버텍스 주소. 위치마다 호스트가 다르고, 프로젝트가 없으면 빠른 시작(express) 키용 주소를 쓴다. */
export function vertexUrl(s, project, tail, version = "v1") {
  const loc = (s.location || "global").trim();
  if (!/^[a-z0-9-]{1,40}$/.test(loc)) throw new ApiError("버텍스 위치 이름이 이상해요. global, us, us-central1 처럼 적어 주세요.", { fatal: true });
  const host = loc === "global" ? "https://aiplatform.googleapis.com" : /^(us|eu)$/.test(loc) ? `https://aiplatform.${loc}.rep.googleapis.com` : `https://${loc}-aiplatform.googleapis.com`;
  const root = (s.relay || "").trim().replace(/\/+$/, "").replace(/\/v1(beta1?)?$/, "") || host;
  return `${root}/${version}/${project ? `projects/${encodeURIComponent(project)}/locations/${loc}/` : ""}${tail}`;
}

async function google(s) {
  if (s.provider === "gemini") {
    const root = "https://generativelanguage.googleapis.com/v1beta/models";
    return { gen: `${root}/${encodeURIComponent(s.model || "")}:generateContent`, list: `${root}?pageSize=1000`, headers: { "Content-Type": "application/json", "x-goog-api-key": s.key } };
  }
  const account = readAccount(s.key);
  const project = account?.project_id || (s.project || "").trim();
  const headers = { "Content-Type": "application/json" };
  if (account) headers.Authorization = `Bearer ${await bearer(account, ApiError)}`;
  else headers["x-goog-api-key"] = s.key;
  return {
    gen: vertexUrl(s, project, `publishers/google/models/${encodeURIComponent(s.model || "")}:generateContent`),
    list: vertexUrl({ ...s, location: "global" }, "", "publishers/google/models?pageSize=300", "v1beta1"),
    headers,
    project: account && project,
  };
}

const base = (s) => (s.provider === "openai" ? PROVIDERS.openai.base : s.baseUrl.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, ""));
const openaiHeaders = (s) => ({ "Content-Type": "application/json", ...(s.key && { Authorization: `Bearer ${s.key}` }) });

/** 자주 나는 오류를 할 일로 풀어 쓴다 */
export function explain(s, status, msg) {
  const google = isGoogle(s.provider);
  if (s.provider === "vertex" && /API keys are not supported/i.test(msg)) return "버텍스에서 받지 않는 키예요. AI Studio에서 만든 키라면 제공자를 'Google Gemini'로 바꾸고, 버텍스를 쓰려면 서비스 계정 JSON을 넣어 주세요.";
  if (google && /API key not valid/i.test(msg)) return "API 키가 맞지 않아요. 버텍스용 키라면 제공자를 'Google Vertex AI'로 바꿔 주세요.";
  if (status === 401) return "인증에 실패했어요. 키를 다시 확인해 주세요.";
  if (status === 403 && /has not been used|disabled|SERVICE_DISABLED/i.test(msg)) return "이 프로젝트에서 API가 꺼져 있어요. 구글 클라우드 콘솔에서 aiplatform.googleapis.com을 켜 주세요.";
  if (status === 403) return "이 키(또는 서비스 계정)에 권한이 없어요. 버텍스라면 서비스 계정에 'Vertex AI 사용자' 역할이 필요해요.";
  if (status === 404 && google) return `이 위치에서 ${s.model || "모델"}을(를) 찾지 못했어요. 모델 이름을 확인하거나 위치를 global로 바꿔 주세요.`;
  if (status === 429) return "요청 한도에 걸렸어요. 잠시 뒤에 다시 하거나, 동시 요청 수를 줄이거나, 다른 모델을 골라 주세요.";
  return "";
}

async function call(s, url, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("서버에 연결하지 못했어요. 인터넷이나 주소를 확인해 주세요. 주소가 맞는데도 계속되면 그 서버가 브라우저 접속(CORS)을 막은 거예요.", { retry: true });
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    const e = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = e?.message || (typeof e === "string" ? e : "") || text.slice(0, 200) || res.statusText;
    const delay = /retry in ([\d.]+)s/i.exec(msg)?.[1] || /"retryDelay":\s*"([\d.]+)s"/.exec(text)?.[1] || res.headers.get("retry-after");
    const again = res.status === 429 || res.status === 408 || res.status >= 500;
    const quota = res.status === 429 && /billing|insufficient_quota|per day|PerDay/i.test(text);
    const help = explain(s, res.status, msg);
    throw new ApiError(`${help ? help + " " : ""}(${res.status}: ${msg.slice(0, 300)})`, { retry: again && !quota, fatal: !again || quota, wait: delay ? Math.min(+delay * 1000 || 0, 70000) : 0, status: res.status, raw: text });
  }
  if (!data) throw new ApiError("서버가 알아볼 수 없는 답을 보냈어요.", { retry: true });
  return data;
}

/** 400 오류 글에서 어떤 옵션이 문제인지 짚는다 */
function blame(e, sent) {
  if (e.status !== 400) return null;
  const t = e.raw;
  if (sent.thinking && /think/i.test(t)) return "thinking";
  if (sent.schema && /schema|mime|response_?format|json/i.test(t)) return "schema";
  if (sent.temperature && /temperature|sampling/i.test(t)) return "temperature";
  return null;
}

/** 요청을 보내고, 옵션 때문에 거절당하면 그 옵션을 빼고 다시 보낸다 */
async function negotiate(s, make, send) {
  for (;;) {
    const body = make();
    const cfg = body.generationConfig || {};
    const sent = { thinking: cfg.thinkingConfig, schema: cfg.responseSchema || body.response_format, temperature: cfg.temperature ?? body.temperature };
    try {
      return await send(body);
    } catch (e) {
      const why = blame(e, sent);
      if (!why || refusals(s).has(why)) throw e;
      refusals(s).add(why);
    }
  }
}

/** 대화 한 번. 답의 글을 돌려준다. schema 는 응답 JSON 모양 */
export async function chat(s, req) {
  if (isGoogle(s.provider)) {
    const g = await google(s);
    const data = await negotiate(s, () => geminiBody(s, req), (body) => call(s, g.gen, { method: "POST", headers: g.headers, signal: req.signal, body: JSON.stringify(body) }));
    const c = data.candidates?.[0];
    if (!c) throw new ApiError(`답이 막혔어요 (${data.promptFeedback?.blockReason || "이유 없음"})`, { split: true });
    if (/^(MAX_TOKENS|CONTINUATION)$/.test(c.finishReason)) throw new ApiError("답이 너무 길어서 잘렸어요.", { split: true });
    const text = (c.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
    if (!text) throw new ApiError(`빈 답이 왔어요 (${c.finishReason || "이유 없음"})`, { split: true });
    return text;
  }
  const make = () => {
    const no = refusals(s);
    return {
      model: s.model,
      ...(s.temperature !== "" && s.temperature != null && !no.has("temperature") && { temperature: +s.temperature }),
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: s.tail?.trim() ? `${req.user}\n\n${s.tail.trim()}` : req.user },
      ],
      ...(s.provider === "openai" && !no.has("schema") && { response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: closed(req.schema) } } }),
    };
  };
  const data = await negotiate(s, make, (body) => call(s, `${base(s)}/chat/completions`, { method: "POST", headers: openaiHeaders(s), signal: req.signal, body: JSON.stringify(body) }));
  const c = data.choices?.[0];
  if (c?.finish_reason === "length") throw new ApiError("답이 너무 길어서 잘렸어요.", { split: true });
  if (c?.message?.refusal || c?.finish_reason === "content_filter") throw new ApiError("모델이 이 부분의 번역을 거절했어요.", { split: true });
  if (!c?.message?.content) throw new ApiError("빈 답이 왔어요.", { split: true });
  return c.message.content;
}

const upper = (x) => (Array.isArray(x) ? x : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "type" && typeof v === "string" ? v.toUpperCase() : upper(v)])) : x);
const closed = (x) =>
  x.type === "object"
    ? { type: "object", additionalProperties: false, required: Object.keys(x.properties), properties: Object.fromEntries(Object.entries(x.properties).map(([k, v]) => [k, closed(v)])) }
    : x.type === "array"
      ? { type: "array", items: closed(x.items) }
      : x;

const NOT_CHAT = /embed|image|imagen|veo|lyria|tts|audio|live|robotics|computer|transcri|speech|cyber/i;

/** 쓸 수 있는 모델 이름 목록 */
export async function listModels(s) {
  if (isGoogle(s.provider)) {
    const g = await google(s);
    const headers = { ...g.headers, ...(g.project && { "x-goog-user-project": g.project }) };
    const data = await call(s, g.list, { headers });
    const rows = data.models || data.publisherModels || [];
    const names = rows
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => m.name.replace(/^.*models\//, "").replace(/@.*$/, ""))
      .filter((n) => /^(gemini|gemma)/.test(n) && !NOT_CHAT.test(n));
    const known = KNOWN_GEMINI.filter((n) => names.includes(n));
    return [...new Set([...known, ...names])];
  }
  const data = await call(s, `${base(s)}/models`, { headers: openaiHeaders(s) });
  return (data.data || []).map((m) => m.id).filter((id) => s.provider !== "openai" || (/^(gpt|o\d|chatgpt)/.test(id) && !/audio|realtime|image|tts|transcribe|search|instruct|codex/.test(id)));
}
