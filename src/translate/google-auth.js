// 서비스 계정 JSON으로 구글 접속 토큰을 받는다. 비밀 키는 서명에만 쓰고 밖으로 보내지 않는다.
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const cache = new Map();

/** 서비스 계정 JSON이면 객체, 아니면 null */
export function readAccount(text) {
  if (!/^\s*\{/.test(text || "")) return null;
  try {
    const a = JSON.parse(text);
    return a.type === "service_account" && a.private_key && a.client_email ? a : null;
  } catch {
    return null;
  }
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

export async function bearer(account, ErrorType = Error) {
  const id = account.client_email + account.private_key_id;
  const hit = cache.get(id);
  if (hit && (await hit).until > Date.now()) return (await hit).token;
  const job = fetchToken(account, ErrorType);
  cache.set(id, job);
  try {
    return (await job).token;
  } catch (e) {
    cache.delete(id);
    throw e;
  }
}

async function fetchToken(a, ErrorType) {
  if (!globalThis.crypto?.subtle) throw new ErrorType("이 주소에서는 브라우저가 서명 기능을 막아요. index.html을 직접 열거나 https 주소로 열어 주세요.", { fatal: true });
  let key;
  try {
    const der = Uint8Array.from(atob(a.private_key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
    key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new ErrorType("서비스 계정 JSON의 private_key를 읽지 못했어요. 파일 내용을 빠짐없이 넣었는지 확인해 주세요.", { fatal: true });
  }
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: "RS256", typ: "JWT", kid: a.private_key_id })}.${enc({ iss: a.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: TOKEN_URL, iat: now - 10, exp: now + 3500 })}`;
  const sign = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body));
  let res;
  try {
    res = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${b64url(sign)}` }) });
  } catch {
    throw new ErrorType("구글 로그인 서버에 연결하지 못했어요.", { retry: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!data.access_token) throw new ErrorType(`서비스 계정 로그인에 실패했어요. ${/invalid_grant/.test(data.error) ? "키가 삭제됐거나 컴퓨터 시계가 틀렸을 수 있어요. " : ""}(${data.error_description || data.error || res.status})`, { fatal: res.status < 500, retry: res.status >= 500 });
  return { token: data.access_token, until: Date.now() + ((data.expires_in || 3600) - 120) * 1000 };
}
