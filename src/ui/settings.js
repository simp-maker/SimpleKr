import { SOURCES } from "../core/cjk.js";
import { local, secret } from "../core/store.js";
import { readAccount } from "../translate/google-auth.js";
import { NAME_STYLES, PAIRS } from "../translate/prompts.js";
import { ENGINES } from "../translate/machine.js";
import { isGoogle, KNOWN_GEMINI, listModels, PROVIDERS, thinkingLevels } from "../translate/providers.js";
import { tryOut } from "../translate/runner.js";
import { h, pick, save, toast } from "./dom.js";

const DEF = {
  provider: "gemini",
  baseUrl: "",
  models: {},
  location: "global",
  project: "",
  relay: "",
  thinking: "MEDIUM",
  temperature: "",
  parallel: 3,
  remember: true,
  source: "zh",
  target: "ko",
  names: "pinyin",
  narration: "plain",
  rename: true,
  extra: "",
  tail: "",
  polish: false,
  comments: false,
  logs: false,
  keepKeys: true,
  renameBook: true,
  engine: "google",
  mtRegion: "koreacentral",
};
const LEVELS = { LOW: "낮음 (빠르고 저렴)", MEDIUM: "중간 (권장)", HIGH: "높음", XHIGH: "아주 높음 (느리고 비쌈)" };

export const pairOf = (s) => `${s.source}-${s.target}`;
function repair(s) {
  if (!PROVIDERS[s.provider]) s.provider = DEF.provider;
  if (!NAME_STYLES[s.names]) s.names = DEF.names;
  if (!PAIRS[pairOf(s)]) Object.assign(s, { source: DEF.source, target: DEF.target });
  if (!ENGINES[s.engine]) s.engine = DEF.engine;
  return s;
}

export function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(local.get("skr3.settings", "{}"));
  } catch {}
  s = { ...DEF, ...s };
  if (!local.get("skr3.settings")) {
    // 2.x에서 쓰던 제공자와 모델을 이어받는다 (API 키는 같은 이름으로 저장돼 있다)
    const p = local.get("apiProvider");
    if (PROVIDERS[p]) s.provider = p;
    if (local.get("apiModel")) s.models = { [s.provider]: local.get("apiModel") };
  }
  return repair(s);
}
export const storeSettings = ({ mtOpen, ...s }) => local.set("skr3.settings", JSON.stringify(s));

/** 요청에 쓸 설정. 빠진 것이 있으면 이유를 던진다. */
export function ready(s, needModel = true) {
  const key = secret.get(PROVIDERS[s.provider].keyName).trim();
  const model = (s.models[s.provider] || "").trim();
  if (s.provider === "compat" && !s.baseUrl.trim()) throw new Error("API 설정에 주소를 넣어 주세요.");
  if (s.provider !== "compat" && !key) throw new Error(s.provider === "vertex" ? "API 설정에 서비스 계정 JSON이나 버텍스 API 키를 넣어 주세요." : "API 설정에 API 키를 넣어 주세요.");
  if (s.provider === "vertex" && /^\{/.test(key) && !readAccount(key)) throw new Error("서비스 계정 JSON이 아니거나 내용이 잘렸어요. 파일을 다시 골라 주세요.");
  if (needModel && !model) throw new Error("API 설정에서 모델을 골라 주세요.");
  return { ...s, key, model };
}

/** 기계번역에 쓸 설정. 구글은 따로 넣은 키가 없으면 버텍스의 서비스 계정을 같이 쓴다. */
export function machineReady(s) {
  const own = secret.get(MT_KEY[s.engine] || "").trim();
  const shared = s.engine === "google" && !own ? secret.get(PROVIDERS.vertex.keyName).trim() : "";
  const key = own || (readAccount(shared) ? shared : "");
  if (MT_KEY[s.engine] && !key) throw new Error(s.engine === "google" ? "기계번역 설정에 구글 번역 API 키를 넣거나, 버텍스에 서비스 계정 JSON을 넣어 주세요." : "기계번역 설정에 애저 번역기 키를 넣어 주세요.");
  return { engine: s.engine, key, region: s.mtRegion };
}
const MT_KEY = { google: "mtGoogleKey", azure: "mtAzureKey" };
const MT_NOTE = {
  google: "비워 두면 버텍스에 넣은 서비스 계정 JSON을 같이 써요. 구글 클라우드에서 Cloud Translation API를 켜야 해요.",
  azure: "애저에서 만든 번역기(Translator)의 키예요.",
  browser: "컴퓨터의 최신 크롬이나 엣지에서만 돼요. 처음 한 번은 번역 모델을 내려받아요.",
  paste: "문장을 번호 붙은 글로 복사해 드려요. 번역 사이트 결과를 그대로 붙여넣으면 돼요.",
};

const field = (label, input, note) => h("label.field", h("span", label), input, note && h("small", note));

export function settingsPanel(s, { onOptions, onPair }) {
  const root = h("div.stack");
  const put = (k) => (e) => {
    s[k] = e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" && e.target.value ? +e.target.value : e.target.value;
    storeSettings(s);
  };
  const select = (k, opts, after) => h("select", { onchange: (e) => (put(k)(e), after?.()) }, ...opts.map(([v, t]) => h("option", { value: v, selected: s[k] === v }, t)));
  const checkbox = (k, label, note, after) => h("label.check", h("input", { type: "checkbox", checked: s[k], onchange: (e) => (put(k)(e), after?.()) }), h("span", label, note && h("small", note)));

  /** 키 칸. 버텍스는 서비스 계정 JSON 파일도 받는다 */
  const keyField = (P) => {
    const now = secret.get(P.keyName);
    const keep = (v) => secret.set(P.keyName, v.trim(), s.remember);
    if (s.provider !== "vertex") return field("API 키", h("input", { type: "password", value: now, autocomplete: "off", onchange: (e) => keep(e.target.value) }));
    const account = readAccount(now);
    const load = async () => {
      const text = await (await pick(".json,application/json")).text();
      if (!readAccount(text)) return toast("서비스 계정 JSON 파일이 아니에요. 구글 클라우드의 서비스 계정에서 만든 키 파일을 골라 주세요.", "error");
      keep(text);
      draw();
    };
    return h(
      "div.field",
      h("span", "서비스 계정 JSON 또는 버텍스 API 키"),
      account
        ? h("p.keycard", account.client_email, h("small", `프로젝트 ${account.project_id}`))
        : h("input", { type: "password", value: now, autocomplete: "off", placeholder: "API 키를 쓰면 여기에", onchange: (e) => (keep(e.target.value), readAccount(e.target.value) && draw()) }),
      h("div.row", h("button.btn.small", { onclick: load }, account ? "다른 JSON 파일" : "JSON 파일 고르기"), account && h("button.btn.small", { onclick: () => (keep(""), draw()) }, "지우기")),
    );
  };

  const setPair = (pair) => {
    [s.source, s.target] = pair.split("-");
    storeSettings(s);
    draw();
    onPair();
  };
  root.setPair = setPair;

  const draw = () => {
    const P = PROVIDERS[s.provider];
    const google = isGoogle(s.provider);
    const vertex = s.provider === "vertex";
    const model = h("input", { value: s.models[s.provider] || "", placeholder: google ? "예: gemini-helium" : "모델 이름", autocomplete: "off", spellcheck: false });
    const setModel = (v) => {
      s.models[s.provider] = model.value = v.trim();
      storeSettings(s);
      drawThinking();
    };
    model.onchange = () => setModel(model.value);
    const chooser = h("div");
    const offer = (names) => chooser.replaceChildren(h("select", { ariaLabel: "모델 목록", onchange: (e) => e.target.value && setModel(e.target.value) }, h("option", { value: "" }, `목록에서 고르기 (${names.length}개)`), ...names.map((n) => h("option", { value: n, selected: n === model.value }, n))));
    if (google) offer(KNOWN_GEMINI);

    const thinking = h("div");
    const drawThinking = () => {
      const levels = google ? thinkingLevels(s.models[s.provider] || "gemini-helium") : [];
      thinking.replaceChildren(...(levels.length ? [field("생각하는 정도", select("thinking", [...levels.map((l) => [l, LEVELS[l]]), ["", "모델 기본값"]]))] : []));
    };
    drawThinking();

    const busy = (fn) => async (e) => {
      const b = e.target;
      b.disabled = true;
      try {
        await fn();
      } catch (err) {
        toast(err.message, "error");
      }
      b.disabled = false;
    };
    const fetchModels = busy(async () => {
      const names = await listModels(ready(s, false));
      if (!names.length) throw new Error("받은 모델 목록이 비어 있어요. 모델 이름을 직접 적어 주세요.");
      offer(names);
      toast(`모델 ${names.length}개를 불러왔어요.`, "ok");
    });
    const test = busy(async () => {
      const t = Date.now();
      const out = await tryOut(ready(s));
      toast(`연결됐어요 (${((Date.now() - t) / 1000).toFixed(1)}초). 시험 번역: ${out || "(빈 답)"}`, "ok");
    });

    root.replaceChildren(
      ...[
        field("API 제공자", select("provider", Object.entries(PROVIDERS).map(([k, v]) => [k, v.name]), draw)),
        s.provider === "compat" && field("주소", h("input", { value: s.baseUrl, placeholder: "https://openrouter.ai/api/v1", onchange: put("baseUrl") })),
        keyField(P),
        checkbox("remember", "키를 이 브라우저에 기억하기", "끄면 창을 닫을 때 지워요.", () => secret.set(P.keyName, secret.get(P.keyName), s.remember)),
        vertex && field("위치", h("input", { value: s.location, spellcheck: false, onchange: (e) => ((e.target.value = e.target.value.trim() || "global"), put("location")(e)) }), "보통 global이면 돼요. 최신 모델은 global, us, eu에서 쓸 수 있어요."),
        h("div.field", h("span", "모델"), model, chooser, h("div.row", h("button.btn.small", { onclick: fetchModels }, "목록 새로 불러오기"), h("button.btn.small", { onclick: test }, "연결 시험"))),
        thinking,
        h("hr"),
        field("번역 방향", h("select", { onchange: (e) => setPair(e.target.value) }, ...Object.entries(PAIRS).map(([k, v]) => h("option", { value: k, selected: k === pairOf(s) }, v)))),
        s.source === "zh" && s.target === "ko" && field("중국 이름 표기", select("names", Object.entries(NAME_STYLES).map(([k, v]) => [k, v[0]]))),
        s.target === "ko" && field("이야기 말투", select("narration", [["plain", "~다 (소설체)"], ["polite", "~했어요 / ~했습니다"]])),
        s.source !== "en" && checkbox("rename", "코드 이름도 통일해서 번역", "변수, 상태 값, 태그 이름을 카드 전체에서 한꺼번에 바꿔요. 월드인포 이름처럼 바꾸면 안 되는 것은 그대로 둬요.", onOptions),
        checkbox("polish", "한 번 더 다듬기", "번역한 뒤 어색한 문장을 고쳐요. 요청이 두 배로 늘어요."),
        checkbox("keepKeys", "로어북 키워드에 원문도 남기기", `${SOURCES[s.source]} 키워드로도 항목이 켜져요. 스크립트가 원문으로 부를 때도 작동해요.`),
        checkbox("renameBook", "로어북 이름도 바꾸기", "실리태번에 원본 로어북이 있어도 섞이지 않아요. 코드가 이름으로 찾는 로어북은 그대로 둬요."),
        checkbox("comments", "코드 주석도 번역", null, onOptions),
        checkbox("logs", "콘솔 기록도 번역", null, onOptions),
        field("추가 지시문", h("textarea", { rows: 3, value: s.extra, placeholder: s.target === "en" ? "예: 영국식 철자로" : "예: 여주인공은 반말, 집사는 하오체", onchange: put("extra") })),
        h(
          "details",
          { open: s.mtOpen },
          h("summary", "기계번역"),
          h(
            "div.stack",
            field("번역기", select("engine", Object.entries(ENGINES), () => ((s.mtOpen = true), draw())), MT_NOTE[s.engine]),
            MT_KEY[s.engine] && field("키", h("input", { type: "password", value: secret.get(MT_KEY[s.engine]), autocomplete: "off", onchange: (e) => secret.set(MT_KEY[s.engine], e.target.value.trim(), s.remember) })),
            s.engine === "azure" && field("지역", h("input", { value: s.mtRegion, spellcheck: false, onchange: put("mtRegion") })),
          ),
        ),
        h(
          "details",
          h("summary", "고급"),
          h(
            "div.stack",
            vertex && field("프로젝트 ID", h("input", { value: s.project, placeholder: "API 키만 쓸 때는 비워 두세요", onchange: put("project") }), "서비스 계정 JSON을 넣었다면 필요 없어요."),
            vertex && field("중계 주소", h("input", { value: s.relay, placeholder: "비워 두면 구글에 바로 연결", onchange: put("relay") }), "한국에서 답이 안 올 때, 구글 주소 대신 쓸 중계 서버 주소를 넣어요. 키도 그 서버로 가니 직접 만든 서버만 쓰세요."),
            field("요청 맨 끝에 붙일 글", h("textarea", { rows: 2, value: s.tail, onchange: put("tail") })),
            field("온도", h("input", { type: "number", min: 0, max: 2, step: 0.1, value: s.temperature, placeholder: "비워 두면 모델 기본값", onchange: put("temperature") }), google && "제미니 4 계열은 이 값을 쓰지 않아서 보내지 않아요."),
            field("동시에 보낼 요청 수", h("input", { type: "number", min: 1, max: 10, value: s.parallel, onchange: put("parallel") }), "요청 한도에 자주 걸리면 1로 줄이세요."),
            h(
              "div.row",
              h("button.btn.small", { onclick: () => save("SimpleKr_settings.json", JSON.stringify(s, null, 2)) }, "설정 내보내기 (키 제외)"),
              h("button.btn.small", {
                onclick: async () => {
                  try {
                    const v = JSON.parse(await (await pick(".json")).text());
                    const pair = pairOf(s);
                    for (const k in DEF) if (typeof v[k] === typeof DEF[k]) s[k] = v[k];
                    storeSettings(repair(s));
                    draw();
                    pair === pairOf(s) ? onOptions() : onPair();
                  } catch {
                    toast("설정 파일을 읽지 못했어요.", "error");
                  }
                },
              }, "가져오기"),
            ),
          ),
        ),
      ].filter(Boolean),
    );
  };
  draw();
  return root;
}
