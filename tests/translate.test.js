import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { check, tidy } from "../src/translate/check.js";
import { readJson, readNames, translate } from "../src/translate/runner.js";
import { run } from "./helpers.js";

const unit = (code) => run("a.js", code).units[0];
const real = globalThis.fetch;
afterEach(() => (globalThis.fetch = real));

test("검사: 자리 표시가 빠지거나 겹치거나 중국어가 남으면 거른다", () => {
  const u = unit("alert(`第${n}楼`)");
  assert.equal(check(u, "⟦1⟧번째 메시지").error, undefined);
  assert.ok(check(u, "번째 메시지").error);
  assert.ok(check(u, "⟦1⟧ ⟦1⟧").error);
  assert.ok(check(u, "⟦1⟧ ⟦2⟧").error);
  assert.ok(check(u, "第⟦1⟧楼").error);
  assert.ok(check(u, "<b>⟦1⟧</b>번째 메시지").error);
  const t = unit("el.innerHTML='他是<b>魔王</b>的儿子'");
  assert.ok(check(t, "⟦2⟧마왕⟦1⟧의 아들").error);
  assert.ok(!check(t, "그는 ⟦1⟧마왕⟦2⟧의 아들").error);
});

test("문장부호를 한국어식으로 바꾼다", () => {
  assert.equal(tidy("안녕，세상。좋아！（응）", "x"), "안녕, 세상. 좋아!(응)");
  assert.equal(tidy('"저장"', "保存"), "저장");
  assert.equal(tidy('"안녕"', '"你好"'), '"안녕"');
});

test("코드 울타리나 생각 글이 붙은 답도 읽는다", () => {
  assert.deepEqual(readJson('<think>{x}</think>```json\n{"t":[{"i":1,"k":"가"}]}\n```'), [{ i: 1, k: "가" }]);
  assert.throws(() => readJson("죄송합니다"));
});

const setup = () => {
  const { units } = run("a.js", "a('一');a('二');a('三');a('四')".replaceAll("a(", "alert("));
  const ctx = { units, order: new Map(units.map((u, i) => [u, i])), glossary: [["一", "하나"]], card: "" };
  const got = {};
  const fail = {};
  const on = { done: (u, t) => (got[u.src] = t), fail: (u, w) => (fail[u.src] = w), progress() {}, wait() {} };
  const set = { provider: "compat", baseUrl: "http://x/v1", key: "k", model: "m", target: "ko", names: "auto", narration: "plain", parallel: 2 };
  return { units, ctx, got, fail, on, set };
};
const reply = (fn) => {
  globalThis.fetch = async (_, init) => {
    const q = JSON.parse(JSON.parse(init.body).messages[1].content);
    const r = fn(q.groups.flatMap((g) => g.items), q);
    return r instanceof Response ? r : new Response(JSON.stringify({ choices: [{ finish_reason: r.cut ? "length" : "stop", message: { content: JSON.stringify({ t: r }) } }] }));
  };
};

test("걸린 문장만 이유를 붙여 다시 묻고, 끝내 안 되면 원문으로 남긴다", async () => {
  const s = setup();
  let fixes = 0;
  reply((items) => items.map((x) => (x.fix && fixes++, { i: x.i, k: x.src === "二" && !x.fix ? "二" : x.src === "三" ? "三" : "번역" })));
  await translate(s.set, s.ctx, s.units, s.on, new AbortController().signal);
  assert.deepEqual(Object.keys(s.got).sort(), ["一", "二", "四"].sort());
  assert.deepEqual(s.fail, { 三: "중국어가 남음" });
  assert.equal(fixes, 3);
});

test("답이 잘리면 반으로 나눠 다시 묻는다", async () => {
  const s = setup();
  reply((items) => (items.length > 1 ? Object.assign([], { cut: true }) : [{ i: 1, k: "번역" }]));
  await translate(s.set, s.ctx, s.units, s.on, new AbortController().signal);
  assert.equal(Object.keys(s.got).length, 4);
});

test("키가 틀리면 바로 멈춘다", async () => {
  const s = setup();
  let n = 0;
  reply(() => (n++, new Response('{"error":{"message":"bad key"}}', { status: 401 })));
  await assert.rejects(translate(s.set, s.ctx, s.units, s.on, new AbortController().signal), /bad key/);
  assert.equal(n, 1);
});

test("다듬기: 초안을 함께 보낸다", async () => {
  const s = setup();
  reply((items, q) => (assert.equal(q.glossary["一"], "하나"), items.map((x) => ({ i: x.i, k: x.draft + "!" }))));
  await translate(s.set, s.ctx, s.units, s.on, new AbortController().signal, () => "초안");
  assert.equal(s.got["四"], "초안!");
});

test("영어 번역 검사", () => {
  const u = unit("alert(`第${n}楼`)");
  assert.equal(check(u, "Message ⟦1⟧", "en").error, undefined);
  assert.ok(check(u, "第⟦1⟧ message", "en").error);
  assert.ok(check(unit("alert('保存已经成功完成了')"), "It has been saved now", "ko").error);
});

test("코드 이름 답: 못 쓰는 것과 겹친 것은 버린다", () => {
  const batch = ["描述", "说明", "状态", "好感度"].map((name) => ({ name, why: "", where: new Set() }));
  const got = readNames(batch, [{ i: 1, k: "설명" }, { i: 2, k: "설명" }, { i: 3, k: "状态" }, { i: 4, k: "현재 호감도" }], []);
  assert.deepEqual([...got], [["描述", "설명"], ["好感度", "현재_호감도"]]);
});
