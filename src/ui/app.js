import { BOOK } from "../core/registry.js";
import { countSrc, detect, hasSrc, hasTerm, SOURCES, useSource } from "../core/cjk.js";
import { analyze, bookName, buildField, nameView, renamed, safeName, settleNames, verifyField } from "../core/project.js";
import { forget, local, recall, remember } from "../core/store.js";
import { exportDoc, openFile, openText } from "../card/document.js";
import { addExternal, download, embedAll, listExternals, removeExternal } from "../card/externals.js";
import { imageAddress, listImages, swapImages } from "../card/images.js";
import { check, LEFT } from "../translate/check.js";
import { baseTerms, namePrompt, PAIRS, systemPrompt, TARGETS } from "../translate/prompts.js";
import { buildRequest, extractTerms, makeBatches, nameRequest, pending, readAnswer, readJson, readNames, translate, translateNames } from "../translate/runner.js";
import { machineTranslate, readSheet, sheet } from "../translate/machine.js";
import { dialog, h, pick, save, toast } from "./dom.js";
import { loadSettings, machineReady, pairOf, ready, settingsPanel } from "./settings.js";

const set = loadSettings();
const S = { doc: null, open: null, guess: "", units: [], notes: [], reg: null, order: new Map(), T: new Map(), fail: new Map(), terms: [], names: [], sites: [], remote: false, own: new Map(), map: new Map(), dropped: new Map(), nameLimit: 60, stopUpdaters: true, unlocked: new Set(), section: null, fieldId: null, filter: "all", q: "", limit: 150, run: null };
const $ = {};
const PAGE = 150;

const THEMES = [["original-pink", "#ea6aa1", "핑크"], ["citrus-grove", "#FDA769", "시트러스"], ["modern-slate", "#414F6B", "슬레이트"], ["deep-forest", "#5d7331", "딥 포레스트"]];

export function start(root) {
  const setTheme = (t) => {
    document.body.dataset.theme = t;
    local.set("selectedTheme", t);
    dots.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.value === t));
  };
  const dots = h("div.dots", ...THEMES.map(([id, c, name]) => h("button", { value: id, title: name, ariaLabel: `${name} 테마`, style: `background:${c}`, onclick: () => setTheme(id) })));
  $.side = h("aside.side");
  $.main = h("main.main");
  root.append(
    h("header.head", h("div", h("h1", "간편 한글화 번역기"), h("p", "봇카드와 스크립트를 깨지지 않게 번역 (중국어, 한국어, 영어)")), dots),
    h("div.layout", $.side, $.main),
    h("footer.foot", "SimpleKr 3.7.1 · 무단 전재 및 상업적 이용 금지"),
  );
  setTheme(local.get("selectedTheme", "original-pink"));
  $.settings = h("details.card", { open: true }, h("summary", "API와 번역 설정"), ($.panel = settingsPanel(set, { onOptions: () => S.doc && reanalyze(), onPair: () => (S.doc ? reopen() : useSource(set.source)) })));
  $.nameBox = h("details.card");
  $.termsBox = h("details.card");
  $.extBox = h("details.card");
  $.imgBox = h("details.card", { ontoggle: () => $.imgBox.open && drawImages() });
  $.noteBox = h("details.card");
  $.side.append($.settings, $.termsBox, $.nameBox, $.extBox, $.imgBox, $.noteBox);
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
  };
  window.onbeforeunload = (e) => S.run && e.preventDefault();
  draw();
}

// ── 파일 열기 ──
async function load(file) {
  if (S.run) return toast("번역을 멈춘 뒤에 다른 파일을 열어 주세요.");
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await openWith(() => openFile(file.name, bytes));
  } catch (e) {
    console.error(e);
    toast("파일을 열지 못했어요. " + e.message, "error");
  }
}

/** open: 파일을 처음부터 다시 여는 함수. 원문 언어가 바뀌면 번역할 칸도 달라져서 다시 연다 */
async function openWith(open) {
  useSource(set.source);
  const doc = await open();
  S.open = open;
  await begin(doc);
}
async function reopen() {
  const old = S.doc.externals;
  useSource(set.source);
  const doc = await S.open();
  // 이미 내려받은 외부 스크립트는 그대로 옮긴다
  for (const [url, x] of old || []) {
    const text = x.field.text;
    const field = { ...x.field, obj: { text }, text };
    doc.fields.push(field);
    (doc.externals ??= new Map()).set(url, { ...x, field });
  }
  await begin(doc);
  if (old?.size) shelve("skr3.externals", [...old.keys()]);
}

async function begin(doc) {
  S.doc = doc;
  S.guess = detect(doc.fields.filter((f) => !/^(js|css|regex|lock)$/.test(f.type)).map((f) => f.text));
  Object.assign(S, { section: null, fieldId: null, filter: "all", q: "", limit: PAGE });
  S.unlocked.clear();
  S.fail.clear();
  S.T.clear();
  S.nameLimit = 60;
  S.stopUpdaters = true;
  S.terms = shelf("skr3.terms")[termKey()] || baseTerms(set);
  S.own = new Map(Object.entries(shelf("skr3.names")[termKey()] || {}));
  await reanalyze();
  $.settings.open = false;
  const before = shelf("skr3.externals")[termKey()] || [];
  const again = listExternals(doc).filter((x) => !x.loaded && before.includes(x.url));
  if (again.length) await fetchExternals(again);
  if (!S.units.some((u) => !u.locked) && (!S.guess || S.guess === set.source)) toast(`번역할 ${SOURCES[set.source]}를 찾지 못했어요.`);
}

async function reanalyze() {
  const r = analyze(S.doc, set);
  Object.assign(S, r);
  S.order = new Map(r.units.map((u, i) => [u, i]));
  for (const u of S.units) if (S.unlocked.has(u.key)) u.locked = false;
  const saved = await recall([...new Set(S.units.map(memo))]);
  const by = new Map(S.units.map((u) => [u.key, u]));
  let n = 0;
  for (const [k, u] of by) {
    const v = saved.get(memo(u));
    if (S.T.has(k) || !v?.t || check(u, v.t, set.target).error) continue;
    S.T.set(k, v);
    if (!u.locked) n++;
  }
  if (n) toast(`전에 번역해 둔 문장 ${n}개를 불러왔어요.`);
  settle();
  draw();
}

const termKey = () => (S.doc.title || S.doc.name) + ({ "zh-ko": "", "zh-en": " [en]" }[pairOf(set)] ?? ` [${pairOf(set)}]`);
// 번역 기억은 카드마다 따로 둔다. 같은 말도 카드가 다르면 이름 표기가 다를 수 있다.
const memo = (u) => termKey() + "\u0000" + u.key;
/** 카드별로 저장한 것 (용어집, 코드 이름) */
function shelf(key) {
  try {
    return JSON.parse(local.get(key, "{}")) || {};
  } catch {
    return {};
  }
}
function shelve(key, value) {
  const all = shelf(key);
  delete all[termKey()];
  all[termKey()] = value;
  local.set(key, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-30))));
}
const saveTerms = () => shelve("skr3.terms", S.terms.filter(([a, b]) => a && b));
const saveNames = () => shelve("skr3.names", Object.fromEntries(S.own));

// ── 코드 이름 통일 ──
/** 이 이름을 바꾸기로 했는가 */
function wants(w) {
  const o = S.own.get(w.name) || {};
  if (!set.rename || o.off || (w.block && !(w.soft && o.force))) return false;
  return !S.remote || !!S.own.get("*")?.force;
}
/** 이름의 번역: 직접 적은 것 > 용어집 > AI */
const nameOf = (w) => safeName(S.own.get(w.name)?.my || S.terms.find(([zh]) => zh === w.name)?.[1] || S.own.get(w.name)?.t || "", w.why, w.name);
/** 바꿀 이름을 정하고, 바꿔도 안전한지 카드를 다시 파싱해서 확인한다 */
function settle() {
  const want = new Map(S.names.filter(wants).map((w) => [w.name, nameOf(w)]).filter((x) => x[1]));
  const force = new Set([...S.own].filter(([, o]) => o.force).map(([n]) => n));
  Object.assign(S, settleNames(S.doc, S, want, set, force));
}
const unnamed = () => S.names.filter((w) => wants(w) && !nameOf(w));

// ── 상태 계산 ──
const has = (u) => S.T.has(u.key);
const state = (u) => (u.locked ? "lock" : S.fail.has(u.key) ? "check" : !has(u) ? "todo" : S.T.get(u.key).warn ? "check" : "done");
function count(units) {
  const c = { all: 0, done: 0, todo: 0, check: 0, lock: 0 };
  for (const u of units) {
    c.all++;
    c[state(u)]++;
  }
  return c;
}
const put = (u, t, extra) => {
  const v = { t, ...extra };
  S.T.set(u.key, v);
  S.fail.delete(u.key);
  remember([[memo(u), v]]);
};
const ctx = () => {
  const desc = S.doc.fields.find((f) => f.key === "description")?.text || "";
  const known = new Set(S.terms.map((t) => t[0]));
  const names = [...S.map].filter(([n]) => n.length > 1 && !known.has(n)).map(([n, t]) => [n, t.replaceAll("_", " ").trim()]);
  return { units: S.units, order: S.order, glossary: [...S.terms, ...names], card: [S.doc.label, S.doc.title, desc.replace(/\s+/g, " ").slice(0, 300)].filter(Boolean).join(" / ") };
};

// ── 화면 ──
function draw() {
  drawTerms();
  drawNames();
  drawExternals();
  drawImages();
  drawNotes();
  if (!S.doc) return $.main.replaceChildren(dropBox());
  $.bar = h("section.card.bar");
  $.nav = h("nav.nav");
  $.rows = h("div.rows");
  $.main.replaceChildren($.bar, h("section.card.work", $.nav, h("div.pane", tools(), $.rows)));
  refresh();
}

function dropBox() {
  const input = h("input", { type: "file", accept: ".png,.json,.js,.html,.htm,.css,.txt,.md,.yaml,.yml", hidden: true, onchange: () => input.files[0] && load(input.files[0]) });
  const area = h("textarea", { rows: 6, placeholder: "또는 글이나 코드를 여기에 붙여넣기" });
  return h(
    "section.card.drop",
    h("h2", "번역할 파일을 여기에 끌어다 놓으세요"),
    h("p", "봇카드(PNG, JSON), 로어북, 정규식, 타번 헬퍼 스크립트, 프리셋, JS, HTML, CSS, TXT"),
    h("div.row.center", h("button.btn.primary", { onclick: () => input.click() }, "파일 고르기"), input),
    area,
    h("div.row.center", h("button.btn", { onclick: () => (area.value.trim() ? openWith(() => openText("붙여넣은 글.txt", area.value)) : toast("먼저 글을 붙여넣어 주세요.")) }, "붙여넣은 글로 시작")),
  );
}

function tools() {
  const f = h("div.tabs");
  $.tabs = f;
  const q = h("input", { type: "search", placeholder: "찾기", value: S.q, ariaLabel: "찾기", oninput: () => ((S.q = q.value.trim()), (S.limit = PAGE), drawRows()) });
  $.fix = h("div.row.fix");
  return h("div.tools", f, q, $.fix);
}

function refresh() {
  drawBar();
  drawNav();
  drawTabs();
  drawRows();
}

function drawBar() {
  $.settings.inert = $.imgBox.inert = $.extBox.inert = $.nameBox.inert = $.termsBox.inert = !!S.run;
  const c = count(S.units);
  const total = c.all - c.lock;
  const ok = total - c.todo - [...S.units].filter((u) => state(u) === "check" && !has(u)).length;
  const running = S.run;
  $.fill = h("i", { style: `width:${total ? (ok / total) * 100 : 0}%` });
  $.status = h("span.muted", running ? running.text : `${total.toLocaleString()}개 중 ${ok.toLocaleString()}개 번역됨${c.check ? `, 확인할 것 ${c.check}개` : ""}`);
  $.bar.replaceChildren(
    ...[
      h("div.row.between", h("div", h("h2", S.doc.name), h("p.muted", `${S.doc.label || "파일"} · ${amount()} → ${TARGETS[set.target]}`)), h("button.btn.small", { disabled: !!running, onclick: () => ((S.doc = null), draw()) }, "다른 파일")),
      S.guess && S.guess !== set.source && !running && suggest(),
      h("div.progress", { role: "progressbar", ariaLabel: "번역 진행", ariaValueNow: ok, ariaValueMax: total }, $.fill),
      h("div.row.between", $.status, h("div.row", running ? h("button.btn.danger", { onclick: () => running.ctl.abort() }, "멈추기") : [h("button.btn", { onclick: manual }, "API 없이 번역"), h("button.btn", { disabled: ok >= total && !unnamed().length, title: "설정에서 고른 번역기로 남은 문장을 번역해요", onclick: machine }, "기계번역"), h(ok < total ? "button.btn.primary" : "button.btn", { disabled: ok >= total && !set.polish && !unnamed().length, onclick: () => runAll() }, ok >= total && set.polish ? "AI로 다듬기" : ok ? "이어서 번역" : "번역 시작"), h(ok < total ? "button.btn.alt" : "button.btn.primary", { disabled: !ok, onclick: finish }, "검사하고 저장")])),
    ].filter(Boolean),
  );
}

/** 원문의 양. 영어는 코드와 섞이므로 번역할 문장에서만 센다 */
function amount() {
  const n = (set.source === "en" ? S.units.filter((u) => !u.locked).map((u) => u.src) : S.doc.fields.map((f) => f.text)).reduce((a, t) => a + countSrc(t), 0);
  return `${SOURCES[set.source]} ${n.toLocaleString()}${set.source === "en" ? "낱말" : "자"}`;
}

/** 파일의 언어가 고른 번역 방향과 다를 때 바꾸자고 묻는다 */
function suggest() {
  const pair = [`${S.guess}-${set.target}`, `${S.guess}-ko`, `${S.guess}-en`].find((p) => PAIRS[p]);
  return h("div.row.between.guess", h("span", `이 파일은 ${SOURCES[S.guess]}로 쓰인 것 같아요.`), h("button.btn.small.primary", { onclick: () => $.panel.setPair(pair) }, `${PAIRS[pair]}로 바꾸기`));
}

function drawNav() {
  const bySection = new Map();
  for (const u of S.units) {
    const s = bySection.get(u.field.section) || bySection.set(u.field.section, new Map()).get(u.field.section);
    const k = u.field.label;
    (s.get(k) || s.set(k, []).get(k)).push(u);
  }
  const item = (label, units, on, click) => {
    const c = count(units);
    const todo = c.todo + c.check;
    return h("button.item", { ariaCurrent: on ? "true" : null, onclick: click, title: label }, h("span", label), h("em", { className: todo ? "" : "ok" }, todo ? String(todo) : c.done ? "완료" : "잠김"));
  };
  const go = (section, label) => () => {
    Object.assign(S, { section, fieldId: label, limit: PAGE });
    refresh();
    $.rows.scrollTop = 0;
  };
  $.nav.replaceChildren(
    item("전체", S.units, !S.section, go(null, null)),
    ...[...bySection].map(([name, fields]) =>
      h("details", { open: S.section === name || bySection.size < 3 }, h("summary", item(name, [...fields.values()].flat(), S.section === name && S.fieldId == null, (e) => (e.preventDefault(), go(name, null)()))), ...(fields.size > 1 ? [...fields].map(([l, us]) => item(l, us, S.section === name && S.fieldId === l, go(name, l))) : [])),
    ),
  );
}

const inScope = () => S.units.filter((u) => (!S.section || u.field.section === S.section) && (S.fieldId == null || u.field.label === S.fieldId));

function drawTabs() {
  const c = count(inScope());
  $.tabs.replaceChildren(
    ...[["all", "전체", c.all], ["todo", "번역 전", c.todo], ["done", "번역됨", c.done], ["check", "확인 필요", c.check], ["lock", "잠김", c.lock]].map(([k, l, n]) =>
      h("button", { ariaPressed: String(S.filter === k), onclick: () => ((S.filter = k), (S.limit = PAGE), drawTabs(), drawRows()) }, `${l} ${n.toLocaleString()}`),
    ),
  );
  $.fix.hidden = S.filter !== "check" || !c.check;
  $.fix.replaceChildren(h("button.btn.small", { disabled: !!S.run, onclick: redoChecks }, `${c.check}개 AI로 다시 번역`), h("small.muted", "그대로 저장해도 카드는 깨지지 않아요. 직접 고친 문장은 건드리지 않아요."));
}

function drawRows() {
  const seen = new Map();
  const list = [];
  for (const u of inScope()) {
    if (S.filter !== "all" && state(u) !== S.filter) continue;
    if (S.q && !u.src.includes(S.q) && !S.T.get(u.key)?.t.includes(S.q)) continue;
    const k = u.key + "\u0002" + u.field.label + (u.locked ? "L" : "");
    if (seen.has(k)) seen.get(k).n++;
    else {
      const x = { u, n: 1 };
      seen.set(k, x);
      list.push(x);
    }
  }
  const out = [];
  let f;
  for (const { u, n } of list.slice(0, S.limit)) {
    const name = [u.field.section, u.field.label, u.field.part].filter(Boolean).join(" › ");
    if (name !== f) out.push(h("h3", (f = name)));
    out.push(row(u, n));
  }
  if (!list.length) out.push(h("p.empty", S.filter === "todo" ? "번역할 것이 남아 있지 않아요." : "보여 줄 문장이 없어요."));
  if (list.length > S.limit) out.push(h("button.btn.more", { onclick: () => ((S.limit += PAGE * 2), drawRows()) }, `더 보기 (${(list.length - S.limit).toLocaleString()}개 남음)`));
  $.rows.replaceChildren(...out);
  requestAnimationFrame(() => $.rows.querySelectorAll("textarea").forEach(grow));
}

const grow = (t) => {
  t.style.height = "auto";
  t.style.height = t.scrollHeight + 2 + "px";
};

function chips(u) {
  const hint = new Map(u.tokens.map((k) => [k.tok, k.hint]));
  return u.src.split(/(⟦\d+⟧)/).map((p) => (hint.has(p) ? h("code", { title: hint.get(p) }, p) : p));
}

function row(u, n) {
  const why = h("small.why");
  const info = () => {
    const st = state(u);
    el.className = "unit " + st;
    why.textContent = u.locked ? (nameView(u.src, S.map) === u.src || u.lockType === "title" ? u.why : `${u.why} (카드 전체에서 통일)`) : S.fail.get(u.key) || S.T.get(u.key)?.warn || (S.T.get(u.key)?.mt ? "기계번역" : "");
    why.hidden = !why.textContent;
  };
  const slots = u.tokens.filter((k) => !k.name);
  const left = h("div.zh", h("p", ...chips(u), n > 1 && h("span.times", ` ×${n}`)), slots.length > 0 && h("small.slots", slots.map((k) => `${k.tok} ${k.hint}`).join("   ")));
  let right;
  if (u.locked) {
    const view = /^(title|id|import|selector|outer|tagged)$/.test(u.lockType) ? u.src : nameView(u.src, S.map);
    right = h("div.ko", h("p", { className: view === u.src ? "muted" : "" }, view === u.src ? "원문 그대로 둠" : view), why, u.soft && h("button.btn.small", { onclick: () => unlock(u) }, "이 말도 번역하기"));
  } else {
    const box = h("textarea", { rows: 1, value: S.T.get(u.key)?.t || "", ariaLabel: "번역", spellcheck: false, oninput: () => grow(box) });
    box.onchange = () => {
      const t = box.value.trim();
      if (!t) {
        S.T.delete(u.key);
        S.fail.delete(u.key);
        forget([memo(u)]);
      } else {
        const c = check(u, t, set.target);
        if (c.error && c.error !== LEFT[set.source]) {
          S.T.delete(u.key);
          S.fail.set(u.key, `${c.error}. 이대로 저장하면 이 문장만 원문으로 남아요.`);
        } else put(u, t, { by: "me" });
      }
      info();
      drawBar();
      drawTabs();
    };
    right = h("div.ko", box, why);
  }
  const el = h("div.unit", left, right);
  info();
  return el;
}

function unlock(u) {
  if (!confirm(`"${u.src}"\n\n${u.why}이라서 잠가 두었어요. 번역하면 상태창이나 버튼이 작동하지 않을 수 있어요. 그래도 번역할까요?`)) return;
  for (const x of S.units) if (x.key === u.key && x.soft) x.locked = false;
  S.unlocked.add(u.key);
  refresh();
}

// ── 번역 ──
async function runAll(only) {
  let conf;
  try {
    conf = ready(set);
  } catch (e) {
    $.settings.open = true;
    return toast(e.message, "error");
  }
  const list = pending(S.units, (u) => has(u) || (only && !only.has(u.key)));
  const ctl = new AbortController();
  S.run = { ctl, text: "번역하는 중이에요…" };
  S.fail.clear();
  drawBar();
  let last = 0;
  const live = (force) => {
    if (!force && Date.now() - last < 700) return;
    last = Date.now();
    if (!$.rows.contains(document.activeElement)) drawRows();
    drawNav();
    drawTabs();
  };
  const on = (what) => ({
    done: (u, t, warn) => (put(u, t, { ...(warn && { warn }), ...(what === "다듬기" && { polished: 1 }) }), live()),
    fail: (u, why) => (what === "번역" && S.fail.set(u.key, why), live()),
    progress: (n, all) => {
      S.run.text = `${what} ${n.toLocaleString()} / ${all.toLocaleString()}`;
      $.status.textContent = S.run.text;
      $.fill.style.width = (n / all) * 100 + "%";
    },
    wait: (e, ms) => ($.status.textContent = `${S.run.text} (요청 한도 때문에 ${Math.ceil(ms / 1000)}초 쉬는 중)`),
  });
  try {
    if (!only && unnamed().length) {
      $.status.textContent = S.run.text = "코드 이름을 정하는 중이에요…";
      await askNames(conf, ctl.signal, (e, ms) => ($.status.textContent = `요청 한도 때문에 ${Math.ceil(ms / 1000)}초 쉬는 중`));
      drawNames();
    }
    if (list.length && !ctl.signal.aborted) await translate(conf, ctx(), list, on("번역"), ctl.signal);
    if (!only && set.polish && !ctl.signal.aborted) {
      const seen = new Set();
      const again = S.units.filter((u) => {
        const v = S.T.get(u.key);
        return !u.locked && v && !v.by && !v.polished && !/^(key|name)$/.test(u.kind) && !seen.has(u.key) && seen.add(u.key);
      });
      if (again.length) await translate(conf, ctx(), again, on("다듬기"), ctl.signal, (u) => S.T.get(u.key).t);
    }
    if (ctl.signal.aborted) toast("멈췄어요. 여기까지 번역한 것은 저장돼 있어요.");
    else if (S.fail.size) toast(`${S.fail.size}개는 번역하지 못해서 원문으로 남겨 뒀어요. '확인 필요'에서 볼 수 있어요.`, "error");
    else toast("번역을 마쳤어요. 훑어본 뒤 '검사하고 저장'을 눌러 주세요.", "ok");
  } catch (e) {
    if (e.name !== "AbortError") {
      console.error(e);
      toast("번역을 멈췄어요. " + e.message, "error");
    }
  }
  S.run = null;
  refresh();
}

/** '확인 필요'에 있는 문장만 AI에게 다시 맡긴다. AI도 못 하면 전에 있던 번역을 되돌린다. */
async function redoChecks() {
  try {
    ready(set);
  } catch (e) {
    $.settings.open = true;
    return toast(e.message, "error");
  }
  const old = new Map();
  const only = new Set();
  for (const u of inScope()) {
    if (state(u) !== "check" || S.T.get(u.key)?.by) continue;
    only.add(u.key);
    if (S.T.has(u.key)) old.set(u.key, S.T.get(u.key));
    S.T.delete(u.key);
  }
  if (!only.size) return toast("직접 고친 문장만 있어서 다시 번역할 것이 없어요.");
  await runAll(only);
  for (const [k, v] of old) if (!S.T.has(k)) S.T.set(k, v), S.fail.delete(k);
  refresh();
}

/** 남은 문장을 기계번역으로 채운다. AI가 못 한 문장만 맡길 수도 있다. */
async function machine() {
  if (set.engine === "paste") return pasteSites();
  let conf;
  try {
    conf = machineReady(set);
  } catch (e) {
    $.settings.open = true;
    return toast(e.message, "error");
  }
  const ctl = new AbortController();
  S.run = { ctl, text: "기계번역하는 중이에요…" };
  S.fail.clear();
  drawBar();
  let last = 0;
  const say = (t) => ($.status.textContent = S.run.text = t);
  const wait = (_, ms) => ($.status.textContent = `요청 한도 때문에 ${Math.ceil(ms / 1000)}초 쉬는 중`);
  const download = (x) => say(`번역 모델을 내려받는 중 ${Math.round(x * 100)}%`);
  try {
    const names = unnamed();
    if (names.length) {
      const rows = [];
      const list = names.map((w) => ({ src: w.name, tokens: [], w }));
      await machineTranslate(conf, S.terms, set.target, list, { done: (u, t) => rows.push({ i: names.indexOf(u.w) + 1, k: t }), fail() {}, progress: (n, all) => say(`코드 이름 ${n} / ${all}`), wait, download }, ctl.signal);
      addNames(readNames(names, rows, S.names.map(nameOf).filter(Boolean)));
      drawNames();
    }
    const list = pending(S.units, has);
    if (list.length && !ctl.signal.aborted)
      await machineTranslate(conf, ctx().glossary, set.target, list, {
        done: (u, t, warn) => put(u, t, { mt: 1, ...(warn && { warn }) }),
        fail: (u, why) => S.fail.set(u.key, why),
        progress: (n, all) => {
          say(`기계번역 ${n.toLocaleString()} / ${all.toLocaleString()}`);
          $.fill.style.width = (n / all) * 100 + "%";
          if (Date.now() - last > 900) (last = Date.now()), drawNav(), drawTabs(), drawRows();
        },
        wait,
        download,
      }, ctl.signal);
    if (ctl.signal.aborted) toast("멈췄어요. 여기까지 번역한 것은 저장돼 있어요.");
    else toast(S.fail.size ? `${S.fail.size}개는 기계번역도 하지 못했어요. '확인 필요'에서 볼 수 있어요.` : "기계번역을 마쳤어요. 설정에서 '한 번 더 다듬기'를 켜면 AI로 다듬을 수 있어요.", S.fail.size ? "error" : "ok");
  } catch (e) {
    if (e.name !== "AbortError") {
      console.error(e);
      toast("기계번역을 멈췄어요. " + e.message, "error");
    }
  }
  S.run = null;
  refresh();
}

/** 파파고나 DeepL 같은 사이트에 붙여넣어 번역한다 */
function pasteSites() {
  const out = h("textarea", { readOnly: true, rows: 9 });
  const ans = h("textarea", { rows: 9, placeholder: "번역 결과를 그대로 붙여넣기" });
  const info = h("p.muted");
  let now;
  let skipped = new Set();
  const show = () => {
    const names = unnamed().filter((w) => !skipped.has(w.name));
    const left = pending(S.units, has).filter((u) => !skipped.has(u.key));
    const list = names.length ? names.map((w) => ({ src: w.name, tokens: [], w })) : left;
    now = { names, ...sheet(list, names.length ? S.terms : ctx().glossary, set.target) };
    out.value = now.text;
    ans.value = "";
    info.textContent = !now.batch.length ? "번역할 것이 남아 있지 않아요." : names.length ? `먼저 코드 이름 ${now.batch.length}개예요.` : `이번 묶음 ${now.batch.length}개 (${now.text.length.toLocaleString()}자), 남은 문장 ${left.length}개`;
  };
  const apply = () => {
    if (!now.batch.length || !ans.value.trim()) return;
    const { ok, bad } = readSheet(now.batch, ans.value, set.target);
    if (!ok.length) return toast("번역 결과를 원문과 맞추지 못했어요. [1], [2] 같은 번호까지 그대로 붙여넣어 주세요.", "error");
    if (now.names.length) {
      const list = now.batch.map((b) => b.u.w);
      const got = readNames(list, ok.map(([u, t]) => ({ i: list.indexOf(u.w) + 1, k: t })), S.names.map(nameOf).filter(Boolean));
      for (const w of list) if (!got.has(w.name)) skipped.add(w.name);
      addNames(got);
      drawNames();
    } else {
      for (const [u, t, warn] of ok) put(u, t, { mt: 1, ...(warn && { warn }) });
      for (const [u, c] of bad) {
        skipped.add(u.key);
        S.fail.set(u.key, `기계번역: ${c.error}`);
      }
    }
    toast(bad.length ? `${ok.length}개를 넣었어요. ${bad.length}개는 검사에 걸려서 '확인 필요'에 두었어요.` : `${ok.length}개를 넣었어요.`, bad.length ? "info" : "ok");
    show();
    refresh();
  };
  dialog(
    "번역 사이트에 붙여넣기",
    h("div.stack", info, h("label.field", h("span", "1. 복사해서 파파고나 DeepL에 붙여넣기 (" + PAIRS[pairOf(set)] + ")"), out), h("button.btn", { onclick: () => navigator.clipboard.writeText(out.value).then(() => toast("복사했어요."), () => (out.select(), toast("Ctrl+C를 눌러 복사해 주세요."))) }, "복사"), h("label.field", h("span", "2. 번역 결과 붙여넣기"), ans)),
    [h("button.btn.primary", { onclick: apply }, "번역 넣고 다음 묶음")],
  );
  show();
}

/** 아직 번역이 없는 코드 이름을 AI에게 묻고, 안전한지 확인한다 */
async function askNames(conf, signal, onWait) {
  const list = unnamed();
  const taken = [...S.names.map(nameOf).filter(Boolean), ...S.names.map((w) => w.name).filter((n) => !hasSrc(n))];
  addNames(await translateNames(conf, ctx(), list, taken, signal, onWait));
  return list.length;
}
function addNames(got) {
  for (const [n, t] of got) S.own.set(n, { ...S.own.get(n), t });
  saveNames();
  settle();
}

/** API 없이: 요청 글을 복사해서 다른 AI 채팅에 붙여넣고, 답을 가져온다 */
function manual() {
  const next = () => makeBatches(pending(S.units, has), { maxChars: 4000, maxItems: 60 })[0];
  const ask = h("textarea", { readOnly: true, rows: 8 });
  const ans = h("textarea", { rows: 8, placeholder: "AI의 답을 그대로 붙여넣기" });
  const info = h("p.muted");
  let batch;
  let names;
  const show = () => {
    names = unnamed().slice(0, 80);
    if (names.length) {
      ask.value = `${namePrompt(set)}\n\n# Rename these now\n${nameRequest(names, ctx(), S.names.map(nameOf).filter(Boolean))}`;
      ans.value = "";
      info.textContent = `먼저 코드 이름 ${names.length}개를 정해요. 문장은 그다음이에요.`;
      return;
    }
    batch = next();
    const left = pending(S.units, has).length;
    ask.value = batch ? `${systemPrompt(set)}\n\n# Translate this now\n${buildRequest(batch, ctx())}` : "";
    ans.value = "";
    info.textContent = batch ? `이번 묶음 ${batch.length}개, 남은 문장 ${left}개` : "번역할 것이 남아 있지 않아요.";
  };
  const apply = () => {
    if (!batch && !names.length) return;
    try {
      if (names.length) {
        const got = readNames(names, readJson(ans.value), S.names.map(nameOf).filter(Boolean));
        for (const w of names) if (!got.has(w.name)) S.own.set(w.name, { ...S.own.get(w.name), off: true });
        addNames(got);
        toast(got.size < names.length ? `이름 ${got.size}개를 정했어요. 답이 없거나 겹친 ${names.length - got.size}개는 원문으로 둘게요.` : `이름 ${got.size}개를 정했어요.`, "ok");
        drawNames();
        show();
        return refresh();
      }
      const { ok, bad } = readAnswer(batch, readJson(ans.value), set.target);
      for (const [u, t, warn] of ok) put(u, t, warn && { warn });
      toast(bad.length ? `${ok.length}개를 넣었어요. ${bad.length}개는 검사에 걸려서 다음 묶음에 다시 넣었어요.` : `${ok.length}개를 넣었어요.`, bad.length ? "info" : "ok");
      show();
      refresh();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  dialog(
    "API 없이 번역",
    h("div.stack", info, h("label.field", h("span", "1. 이 글을 복사해서 AI 채팅에 붙여넣기"), ask), h("button.btn", { onclick: () => navigator.clipboard.writeText(ask.value).then(() => toast("복사했어요."), () => (ask.select(), toast("Ctrl+C를 눌러 복사해 주세요."))) }, "복사"), h("label.field", h("span", "2. AI의 답을 붙여넣기"), ans)),
    [h("button.btn.primary", { onclick: apply }, "번역 넣고 다음 묶음")],
  );
  show();
}

// ── 검사와 저장 ──
/** 로어북의 새 이름. 전에 저장한 것과 번역이 다르면 번호를 올려서, 실리태번에 남은 예전 번역본이 연결되지 않게 한다 */
function newBook() {
  let sum = 0;
  const mix = (t) => [...t].forEach((c) => (sum = (Math.imul(sum, 31) + c.codePointAt(0)) | 0));
  for (const u of S.units) if (u.field.section === "로어북" && !u.locked && has(u)) mix(u.key + S.T.get(u.key).t);
  for (const [n, t] of S.map) mix(n + t);
  const old = shelf("skr3.books")[termKey()];
  const n = !old ? 1 : old.sum === sum ? old.n : old.n + 1;
  const u = S.units.find((x) => x.field.book && !x.locked);
  return { name: bookName(S.book.name, u && S.T.get(u.key)?.t, { target: set.target, n, slash: S.book.slash }), keep: () => shelve("skr3.books", { sum, n }) };
}

async function finish() {
  const by = new Map();
  for (const u of S.units) (by.get(u.field) || by.set(u.field, []).get(u.field)).push(u);
  const book = S.book?.free && set.renameBook ? newBook() : null;
  const map = new Map(book ? [...S.map, [BOOK, book.name]] : S.map);
  const sites = book ? [...S.sites, ...S.book.sites] : S.sites;
  for (const s of sites) if (map.has(s.name)) (by.get(s.field) || by.set(s.field, []).get(s.field)).push(s);
  const base = renamed(S.doc, sites, map);
  const final = new Map();
  const broken = [];
  for (const f of S.doc.fields) {
    const out = buildField(f, by.get(f) || [], (u) => (u.name ? map.get(u.name) : u.locked ? null : S.T.get(u.key)?.t));
    const bad = verifyField(f, out, base.get(f));
    if (bad) broken.push([f, bad]);
    final.set(f, bad ? base.get(f) : out);
  }
  for (const f of S.doc.fields) if (f.book) final.set(f, book?.name ?? f.text);
  const pics = new Map(listImages(S.doc).map((x) => [x.url, (shelf("skr3.images")[termKey()] || {})[x.url]]).filter((x) => x[1]));
  for (const [f, t] of final) final.set(f, swapImages(t, pics));
  let data;
  let packed;
  const files = [...(S.doc.externals?.values() || [])].filter((x) => x.newUrl).map((x) => [x, final.get(x.field)]);
  try {
    packed = await embedAll(S.doc, final);
    data = await exportDoc(S.doc, (f) => final.get(f), { keepKeys: set.keepKeys, usedKeys: S.reg.usedKeys, stopUpdaters: S.stopUpdaters });
  } catch (e) {
    console.error(e);
    return toast("저장할 파일을 만들지 못했어요. " + e.message, "error");
  }
  const c = count(S.units);
  const m = /^(.*?)(\.\w+)?$/.exec(S.doc.name);
  const name = `${m[1].replace(/_(KR|EN)$/, "")}_${set.target === "en" ? "EN" : "KR"}${m[2] || ".txt"}`;
  const line = (ok, text, ...more) => h("li", { className: ok ? "ok" : "warn" }, text, ...more);
  const body = h(
    "div.stack",
    h(
      "ul.report",
      line(!broken.length, broken.length ? `${broken.length}곳은 번역 뒤 구조가 달라져서 원문으로 되돌렸어요.` : "스크립트 문법, HTML 태그, 매크로가 원본과 같아요."),
      ...broken.map(([f, why]) => line(false, `${f.label} ${f.part || ""}: ${why}`)),
      line(!c.todo && !c.check, c.todo + c.check ? `번역 전 ${c.todo}개, 확인 필요 ${c.check}개가 있어요.` : "모든 문장을 번역했어요."),
      S.map.size > 0 && line(true, `코드 이름 ${S.map.size}개를 카드 전체에서 통일해서 바꿨어요. 다시 파싱해 보니 옛 이름을 찾는 코드가 없어요.`),
      S.names.length > S.map.size && line(true, `코드 이름 ${S.names.length - S.map.size}개는 원문 그대로예요.`),
      packed.count > files.length && line(true, `외부 스크립트 ${packed.count - files.length}개를 카드 안에 넣었어요 (${Math.round(packed.bytes / 1024).toLocaleString()}KB 늘어남). 이제 제작자가 고쳐도 자동으로 바뀌지 않아요.`),
      S.book && (book ? line(true, `로어북 이름을 "${book.name}"(으)로 바꿨어요.${S.book.sites.length ? ` 코드에서 이 이름을 찾는 ${S.book.sites.length}곳도 같이 바꿨어요.` : ""} 원본 로어북과 섞이지 않아요.`) : line(false, `로어북 이름은 "${S.book.name}" 그대로예요${S.book.why ? ` (${S.book.why})` : ""}. 실리태번에 같은 이름의 로어북이 있으면 그 내용이 연결되니, 그것부터 지우고 불러와 주세요.`)),
      pics.size > 0 && line(true, `그림 주소 ${pics.size}개를 바꿨어요.${[...pics.values()].some((x) => x[0] === "/") ? " 실리태번 폴더에 둔 그림은 이 컴퓨터의 실리태번에서만 보여요. 카드를 나눠 줄 때는 그림도 같이 주세요." : ""}`),
      S.stopUpdaters && S.doc.updaters?.some((s) => s.enabled) && line(true, "카드 자동 업데이트를 꺼 두었어요."),
      files.length > 0 && line(false, `주소를 바꾼 스크립트 ${files.length}개는 번역한 파일을 그 주소에 직접 올려야 작동해요. `, ...files.map(([x, code]) => h("button.btn.small", { onclick: () => save(x.field.label.replace(/[^\p{L}\p{N}._-]+/gu, "_"), code, "text/plain") }, `${x.field.label} 저장`))),
    ),
    S.map.size > 0 && h("p.muted", "변수 이름이 바뀌었으니 새 채팅으로 시작해 주세요. 예전 채팅에는 원래 이름으로 된 변수가 남아 있어서 상태창이 비어 보일 수 있어요."),
    h("p.muted", `실리태번에 새 카드로 불러와 주세요.${S.book ? " 로어북을 가져오겠냐고 물으면 '예'를 누르고, 묻지 않으면 캐릭터 화면의 '더 보기' 메뉴에서 카드 로어북 가져오기(Import Card Lore)를 고르세요." : ""}`),
  );
  const acts = [h("button.btn.primary", { onclick: () => (book?.keep(), save(name, data, S.doc.format === "png" ? "image/png" : "application/octet-stream")) }, "파일 저장")];
  if (S.doc.format === "text") acts.unshift(h("button.btn", { onclick: () => navigator.clipboard.writeText(new TextDecoder().decode(data)).then(() => toast("복사했어요.")) }, "글 복사"));
  dialog("검사 결과", body, acts);
}

// ── 용어집 ──
function drawTerms() {
  $.termsBox.hidden = !S.doc;
  if (!S.doc) return;
  const rows = h("div.terms");
  const add = (t, at) => {
    const cell = (i, ph) => h("input", { value: t[i] || "", placeholder: ph, ariaLabel: ph, spellcheck: false, onchange: (e) => ((t[i] = e.target.value.trim()), saveTerms(), settle(), drawNames()) });
    const r = h("div.term", { title: t[2] || "" }, cell(0, SOURCES[set.source]), cell(1, TARGETS[set.target]), h("button.x", { ariaLabel: "지우기", onclick: () => ((S.terms = S.terms.filter((x) => x !== t)), r.remove(), saveTerms(), title(), settle(), drawNames()) }, "×"));
    at === "top" ? rows.prepend(r) : rows.append(r);
    return r;
  };
  const sum = h("summary");
  const title = () => (sum.textContent = `용어집 (${S.terms.length})`);
  title();
  S.terms.forEach((t) => add(t));
  const auto = async (e) => {
    const b = e.target;
    let conf;
    try {
      conf = ready(set);
    } catch (err) {
      $.settings.open = true;
      return toast(err.message, "error");
    }
    b.disabled = true;
    b.textContent = "뽑는 중…";
    try {
      const got = await extractTerms(conf, S.doc, S.units, S.reg, new AbortController().signal);
      const old = new Set(S.terms.map((t) => t[0]));
      const fresh = got.filter((t) => !old.has(t[0]));
      S.terms = [...fresh, ...S.terms];
      saveTerms();
      settle();
      drawNames();
      toast(`용어 ${fresh.length}개를 넣었어요. 이름 표기를 확인해 주세요.`, "ok");
      drawTerms();
    } catch (err) {
      toast("용어를 뽑지 못했어요. " + err.message, "error");
      b.disabled = false;
      b.textContent = "카드에서 자동으로 뽑기";
    }
  };
  /** 용어가 들어 있는데 용어집과 다르게 번역된 문장을 번역 전으로 되돌린다 */
  const redo = () => {
    if (S.run) return toast("번역을 멈춘 뒤에 눌러 주세요.");
    const off = S.units.filter((u) => !u.locked && has(u) && !S.T.get(u.key).by && S.terms.some(([zh, ko]) => zh && ko && hasTerm(u.src, zh) && !S.T.get(u.key).t.includes(ko)));
    const keys = new Set(off.map((u) => u.key));
    if (!keys.size) return toast("용어집과 다른 문장이 없어요.", "ok");
    if (!confirm(`용어집과 다르게 번역된 문장 ${keys.size}개를 번역 전으로 되돌릴까요? 직접 고친 문장은 그대로 둬요.`)) return;
    for (const k of keys) S.T.delete(k);
    forget([...new Set(off.map(memo))]);
    S.filter = "todo";
    refresh();
  };
  $.termsBox.replaceChildren(
    sum,
    h("p.muted", "여기 적은 말은 카드 전체에서 똑같이 번역돼요. 번역 시작 전에 이름부터 정해 두면 좋아요."),
    h("div.row", h("button.btn.small", { onclick: auto }, "카드에서 자동으로 뽑기"), h("button.btn.small", { onclick: () => { const t = ["", "", ""]; S.terms.unshift(t); add(t, "top").querySelector("input").focus(); title(); } }, "추가"), h("button.btn.small", { onclick: redo }, "용어집과 다른 문장 되돌리기")),
    rows,
  );
}

// ── 코드 이름 표 ──
function drawNames() {
  $.nameBox.hidden = !S.doc || !S.names.length;
  if ($.nameBox.hidden) return;
  const change = (n, o) => {
    S.own.set(n, { ...S.own.get(n), ...o });
    saveNames();
    settle();
    drawNames();
    drawRows();
  };
  const all = [...S.names].sort((a, b) => !!a.block - !!b.block || b.count - a.count);
  const row = (w) => {
    const on = wants(w);
    const fixed = !set.rename || (w.block && !w.soft) || (S.remote && !S.own.get("*")?.force);
    const why = !set.rename ? "" : w.block && !on ? w.block : on ? S.dropped.get(w.name) : "";
    const toggle = (e) => {
      if (!e.target.checked) return change(w.name, { off: true, force: false });
      if (w.block && !confirm(`${w.block}.\n\n바꾸면 그 코드가 "${w.name}"을(를) 못 찾을 수 있어요. 그래도 바꿀까요?`)) return (e.target.checked = false);
      change(w.name, { off: false, force: !!w.block });
    };
    return h(
      "div.name",
      { title: `${w.why} · ${w.count}곳 · ${[...w.where].slice(0, 4).join(", ")}` },
      h("input", { type: "checkbox", checked: on, disabled: fixed, ariaLabel: `${w.name} 통일해서 번역`, onchange: toggle }),
      h("span", w.name),
      on ? h("input", { value: nameOf(w), placeholder: "번역할 때 정해져요", ariaLabel: `${w.name} 번역`, spellcheck: false, onchange: (e) => change(w.name, { my: safeName(e.target.value, w.why, w.name) }) }) : h("span.muted", "원문"),
      why && h("small.why", why),
    );
  };
  $.nameBox.replaceChildren(
    h("summary", `코드 이름 (${S.map.size} / ${S.names.length})`),
    h("p.muted", "변수, 상태 값, 태그처럼 코드가 글자 그대로 찾는 말이에요. 한 번 정하면 카드 전체에서 똑같이 바뀌어요. 체크를 끄면 원문으로 둬요."),
    ...[
      S.remote && set.rename && h("label.check.warnbox", h("input", { type: "checkbox", checked: !!S.own.get("*")?.force, onchange: (e) => change("*", { force: e.target.checked }) }), h("span", "그래도 통일해서 번역", h("small", "이 카드에는 속을 볼 수 없는 스크립트(다른 서버에 있거나 난독화된 것)가 있어요. 거기서 원래 변수 이름을 찾을 수 있어서 원문으로 두었어요. 다른 서버에 있는 것은 '외부 스크립트'에서 가져오면 안전하게 바꿀 수 있어요."))),
    ].filter(Boolean),
    h("div.names", ...all.slice(0, S.nameLimit).map(row)),
    ...(all.length > S.nameLimit ? [h("button.btn.small", { onclick: () => ((S.nameLimit += 200), drawNames()) }, `더 보기 (${all.length - S.nameLimit}개)`)] : []),
  );
}

// ── 외부 스크립트 ──
/** 주소들을 내려받아 카드의 한 칸처럼 넣는다 */
async function fetchExternals(list) {
  let n = 0;
  const failed = [];
  await Promise.all(
    list.map(async (x) => {
      try {
        addExternal(S.doc, x, await download(x.url));
        n++;
      } catch (e) {
        failed.push([x, e]);
      }
    }),
  );
  if (n) await changedExternals();
  if (failed.length) toast(`${failed.map(([x]) => x.url.split("/").slice(-2).join("/")).join(", ")}: ${failed[0][1].message}`, "error");
  if (n) toast(`외부 스크립트 ${n}개를 가져왔어요. 이제 같이 번역돼요.`, "ok");
}
async function changedExternals() {
  shelve("skr3.externals", [...(S.doc.externals?.keys() || [])]);
  await reanalyze();
}
function drawExternals() {
  const list = S.doc ? listExternals(S.doc) : [];
  $.extBox.hidden = !list.length;
  if (!list.length) return;
  const todo = list.filter((x) => !x.library && !x.updater && !x.loaded);
  const updaters = (S.doc.updaters || []).filter((s) => s.enabled);
  const busy = (fn) => async (e) => {
    e.target.disabled = true;
    e.target.textContent = "내려받는 중…";
    await fn();
    if (e.target.isConnected) drawExternals();
  };
  const row = (x) => {
    const at = S.doc.externals?.get(x.url);
    const kb = at && Math.round(at.field.text.length / 1024);
    const blocked = at && S.notes.find((n) => n.field === at.field && /^(obfuscated|parse)$/.test(n.type));
    return h(
      "div.note",
      h("strong", x.url.split("/").filter(Boolean).slice(-2).map((p) => { try { return decodeURIComponent(p); } catch { return p; } }).join("/")),
      h("p.muted.url", x.url),
      h("p", at ? `가져옴 (${kb.toLocaleString()}KB)${blocked ? ". 제작자가 코드를 못 읽게 섞어 두어서 번역할 수 없어요. 빼는 게 좋아요." : ""}` : x.updater ? "제작자의 새 버전으로 카드를 덮어쓰는 스크립트예요. 가져올 필요 없어요." : x.library ? "여러 카드가 같이 쓰는 라이브러리예요. 그대로 두는 게 좋아요." : "아직 가져오지 않았어요."),
      at && h("label.field", h("span", "카드에 넣지 않고 다른 주소로 바꾸기"), h("input", { value: at.newUrl, placeholder: "비워 두면 카드 안에 넣어요", spellcheck: false, onchange: (e) => (at.newUrl = e.target.value.trim()) })),
      h(
        "div.row",
        at
          ? h("button.btn.small", { onclick: async () => (removeExternal(S.doc, x.url), await changedExternals()) }, "빼기")
          : [
              h("button.btn.small", { onclick: busy(() => fetchExternals([x])) }, "가져오기"),
              h("button.btn.small", {
                onclick: async () => {
                  const f = await pick(".js,.mjs,.html,.htm,.txt");
                  addExternal(S.doc, x, await f.text());
                  await changedExternals();
                },
              }, "파일로 넣기"),
            ],
      ),
    );
  };
  $.extBox.replaceChildren(
    h("summary", `외부 스크립트 (${list.filter((x) => x.loaded).length} / ${list.length})`),
    h("p.muted", "카드가 다른 서버에서 불러오는 코드예요. 가져오면 같이 번역해서 카드 안에 넣어요. 대신 제작자가 고친 내용은 자동으로 받지 못해요. 제작자가 수정을 금지했다면 혼자서만 쓰세요."),
    ...(updaters.length
      ? [h("label.check.warnbox", h("input", { type: "checkbox", checked: S.stopUpdaters, onchange: (e) => (S.stopUpdaters = e.target.checked) }), h("span", "번역본에서는 자동 업데이트 끄기 (추천)", h("small", `"${updaters.map((s) => s.name).join(", ")}"을(를) 켜 두면 번역한 카드가 원본으로 덮어써질 수 있어요.`)))]
      : []),
    ...(todo.length ? [h("div.row", h("button.btn.small.primary", { onclick: busy(() => fetchExternals(todo)) }, `${todo.length}개 모두 가져오기`))] : []),
    h("div.stack", ...list.sort((a, b) => a.library + a.updater - b.library - b.updater).map(row)),
  );
}

// ── 그림 주소 ──
function drawImages() {
  const list = S.doc ? listImages(S.doc) : [];
  $.imgBox.hidden = !list.length;
  if (!list.length) return;
  const mine = shelf("skr3.images")[termKey()] || {};
  const row = (x) => {
    const state = h("span.muted", "확인하는 중…");
    // 칸을 펼쳤을 때만 불러온다
    if ($.imgBox.open) {
      const img = new Image();
      const done = (ok) => ((state.textContent = ok ? "이 컴퓨터에서 잘 보여요" : "이 컴퓨터에서 안 열려요"), (state.className = ok ? "muted" : "bad"));
      const timer = setTimeout(() => done(false), 15000);
      img.onload = () => (clearTimeout(timer), done(true));
      img.onerror = () => (clearTimeout(timer), done(false));
      img.referrerPolicy = "no-referrer";
      img.src = x.url;
    }
    const input = h("input", {
      value: mine[x.url] || "",
      placeholder: "비워 두면 그대로 둬요",
      ariaLabel: `${x.url} 새 주소`,
      spellcheck: false,
      onchange: () => {
        const { url, error } = imageAddress(input.value);
        if (error) return toast(error, "error");
        input.value = url;
        const now = { ...shelf("skr3.images")[termKey()], [x.url]: url };
        if (!url) delete now[x.url];
        shelve("skr3.images", now);
        title();
      },
    });
    return h("div.note", h("p.url", x.url), h("p", state, h("span.muted", ` · ${x.count}곳 (${x.where.slice(0, 2).join(", ")}${x.where.length > 2 ? " 등" : ""})`)), h("label.field", h("span", "새 주소"), input));
  };
  const sum = h("summary");
  const title = () => (sum.textContent = `그림 주소 (${Object.keys(shelf("skr3.images")[termKey()] || {}).length} / ${list.length})`);
  title();
  $.imgBox.replaceChildren(
    sum,
    h("p.muted", "카드가 다른 사이트에서 불러오는 그림이에요. 안 열리는 그림은 다른 곳의 그림으로 바꿀 수 있어요."),
    h("p.muted", "실리태번의 data\\default-user\\user\\images 폴더에 그림을 넣고, 파일 경로를 그대로 붙여넣으면 돼요. 다른 이미지 사이트의 주소(https://)도 돼요."),
    h("div.stack", ...list.map(row)),
  );
}

// ── 알아둘 점 ──
const NOTE = {
  remote: ["다른 서버에서 불러오는 스크립트", "이 파일 안에 코드가 없어서 그 안의 글은 번역하지 못해요. 왼쪽 '외부 스크립트'에서 가져오면 같이 번역할 수 있어요."],
  missing: ["카드에 없는 스크립트 파일", "파일 이름만 적혀 있고 실제 파일이 카드에 없어요. 원래 카드에서도 불러오지 못하던 것이라 번역과는 상관없어요."],
  keyregex: ["정규식으로 된 로어북 키워드", (from, to) => `${from} 채팅에 맞춘 식이라 ${to} 채팅에서는 안 켜질 수 있어요. 직접 고쳐야 해요.`],
  parse: ["문법을 읽지 못한 코드", "깨질 수 있어서 통째로 원문으로 두었어요."],
  chat: ["채팅에서 원문을 찾는 조건", (from, to) => `코드가 채팅 글에 이 말이 있는지 봐요. ${set.source === "en" ? `${to} 채팅에서는 안 켜질 수 있으니 코드에서 직접 고쳐 주세요.` : `왼쪽 '코드 이름'에서 ${to} 채팅에 실제로 나올 말로 정해 주세요. 원문으로 두면 조건이 안 켜져요.`}`],
  obfuscated: ["난독화된 스크립트", "글이 조각나 있어서 원문으로 두었어요."],
  data: ["정규식 칸에 저장된 데이터", "스크립트가 쓰는 데이터라 원문으로 두었어요."],
  extension: ["모르는 확장 데이터", "어떤 확장의 데이터인지 몰라서 원문으로 두었어요."],
  japanese: ["일본어로 보이는 글", "중국어가 아니라서 번역하지 않았어요."],
};
function drawNotes() {
  $.noteBox.hidden = !S.doc;
  if (!S.doc) return;
  const groups = Object.entries(NOTE).map(([k, [t, d]]) => [t, d, S.notes.filter((n) => n.type === k)]).filter((x) => x[2].length);
  $.noteBox.replaceChildren(
    h("summary", `알아둘 점 (${groups.length})`),
    h(
      "div.stack",
      ...groups.map(([t, d, list]) => h("div.note", h("strong", `${t} ${list.length}개`), h("p.muted", typeof d === "function" ? d(SOURCES[set.source], TARGETS[set.target]) : d), h("ul", ...list.slice(0, 12).map((n) => h("li", (n.field && n.type !== "obfuscated" ? n.field.label + ": " : "") + n.text)), list.length > 12 && h("li", `그 밖에 ${list.length - 12}개`)))),
      h("button.btn.small", {
        onclick: async () => {
          if (S.run || !confirm("이 파일의 번역을 모두 지울까요? 직접 고친 것도 지워져요.")) return;
          await forget([...new Set(S.units.map(memo))]);
          S.T.clear();
          S.fail.clear();
          refresh();
        },
      }, "이 파일의 번역 모두 지우기"),
    ),
  );
}
