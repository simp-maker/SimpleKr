import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, test } from "node:test";
import { chat, geminiBody, listModels, thinkingLevels, vertexUrl } from "../src/translate/providers.js";

const real = globalThis.fetch;
afterEach(() => (globalThis.fetch = real));
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = (id) => JSON.stringify({ type: "service_account", project_id: "my-proj", private_key_id: id, client_email: "a@my-proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
const req = { system: "s", user: "u", schema: { type: "object", properties: { t: { type: "array", items: { type: "string" } } } } };
const ok = (text = "{}") => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "생각" }, { text }] } }] });
const set = (o) => ({ provider: "vertex", key: "AQ.k", model: "gemini-helium", location: "global", thinking: "MEDIUM", temperature: 1, ...o });

test("제미니 4 계열에는 거부되는 옵션을 보내지 않는다", () => {
  const b = geminiBody(set({ model: "gemini-4-argon" }), req);
  assert.deepEqual(Object.keys(b.generationConfig).sort(), ["responseMimeType", "responseSchema", "thinkingConfig"]);
  assert.equal(b.contents[0].role, "user");
  assert.equal(geminiBody(set({ model: "gemini-4-argon", thinking: "XHIGH" }), req).generationConfig.thinkingConfig.thinkingLevel, "HIGH");
  const old = geminiBody(set({ model: "gemini-2.5-pro" }), req).generationConfig;
  assert.equal(old.temperature, 1);
  assert.equal(old.thinkingConfig, undefined);
  assert.ok(thinkingLevels("gemini-helium").includes("XHIGH"));
});

test("버텍스 주소", () => {
  assert.equal(vertexUrl(set({}), "", "X"), "https://aiplatform.googleapis.com/v1/X");
  assert.equal(vertexUrl(set({}), "p", "X"), "https://aiplatform.googleapis.com/v1/projects/p/locations/global/X");
  assert.equal(vertexUrl(set({ location: "us" }), "p", "X"), "https://aiplatform.us.rep.googleapis.com/v1/projects/p/locations/us/X");
  assert.equal(vertexUrl(set({ location: "us-central1" }), "p", "X"), "https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/X");
  assert.equal(vertexUrl(set({ relay: "https://r.run.app/vertex/key/v1/" }), "p", "X"), "https://r.run.app/vertex/key/v1/projects/p/locations/global/X");
  assert.throws(() => vertexUrl(set({ location: "evil.com/x" }), "p", "X"));
});

test("서비스 계정: 서명해서 토큰을 받고, 토큰은 다시 쓴다", async () => {
  let tokens = 0;
  const urls = [];
  globalThis.fetch = async (url, init) => {
    if (url.includes("oauth2")) {
      tokens++;
      const [h, p, s] = init.body.get("assertion").split(".");
      assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url")));
      const claim = JSON.parse(Buffer.from(p, "base64url"));
      assert.equal(claim.aud, url);
      assert.match(claim.scope, /cloud-platform/);
      return Response.json({ access_token: "TOKEN", expires_in: 3600 });
    }
    urls.push(url);
    assert.equal(init.headers.Authorization, "Bearer TOKEN");
    return ok('{"t":[]}');
  };
  const s = set({ key: account("k1") });
  assert.deepEqual(await Promise.all([chat(s, req), chat(s, req)]), ['{"t":[]}', '{"t":[]}']);
  assert.equal(tokens, 1);
  assert.equal(urls[0], "https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/publishers/google/models/gemini-helium:generateContent");
});

test("옵션 때문에 400이 나면 그 옵션만 빼고 다시 보내고 기억한다", async () => {
  const sent = [];
  globalThis.fetch = async (_, init) => {
    const c = JSON.parse(init.body).generationConfig || {};
    sent.push(Object.keys(c).join());
    return c.thinkingConfig ? Response.json({ error: { message: "Thinking level MEDIUM is not supported for this model." } }, { status: 400 }) : ok("x");
  };
  const s = set({ model: "gemini-9-future" });
  assert.equal(await chat(s, req), "x");
  assert.equal(await chat(s, req), "x");
  assert.equal(sent.length, 3);
});

test("흔한 오류는 할 일로 알려 준다", async () => {
  globalThis.fetch = async () => Response.json({ error: { message: "API keys are not supported by this API. Expected OAuth2" } }, { status: 401 });
  await assert.rejects(chat(set({}), req), /서비스 계정 JSON/);
  globalThis.fetch = async () => Response.json({ error: { message: "Publisher Model not found" } }, { status: 404 });
  await assert.rejects(chat(set({}), req), /global/);
});

test("모델 목록은 대화용만, 새 모델부터", async () => {
  globalThis.fetch = async () => Response.json({ publisherModels: ["gemini-2.5-pro", "gemini-4-hydrogen", "gemini-3-pro-image", "gemini-helium@001", "text-embedding-005"].map((n) => ({ name: "publishers/google/models/" + n })) });
  assert.deepEqual(await listModels(set({})), ["gemini-helium", "gemini-4-hydrogen", "gemini-2.5-pro"]);
});
