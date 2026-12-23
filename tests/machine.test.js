import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { josa, machineTranslate, readSheet, sheet, wrap } from "../src/translate/machine.js";
import { run } from "./helpers.js";

const real = globalThis.fetch;
afterEach(() => (globalThis.fetch = real));
const unit = (code) => run("a.js", code).units[0];
const go = async (units, terms = [], s = { engine: "google", key: "k" }) => {
  const got = {};
  const fail = {};
  await machineTranslate(s, terms, "ko", units, { done: (u, t, w) => (got[u.src] = [t, w]), fail: (u, w) => (fail[u.src] = w), progress() {} }, new AbortController().signal);
  return { got, fail };
};

test("코드 자리와 용어를 감싸 보내고 되돌린다", () => {
  const u = unit("alert(`{{user}}把${n}个<苹果>给了白娅`)");
  const w = wrap(u, [["白娅", "백아"]], "ko", true);
  assert.equal(w.text, '<span translate="no" class="notranslate">⟦1⟧</span>把<span translate="no" class="notranslate">⟦2⟧</span>个&lt;苹果&gt;给了<span translate="no" class="notranslate">백아</span>');
  assert.equal(w.back('<span translate="no" class="notranslate">⟦1⟧</span>는 <span>백아</span> 를 위해 [2] 개의 &lt;사과&gt;를&#39;'), "{{user}}는 백아를 위해 ⟦1⟧ 개의 <사과>를'");
});

test("받침에 맞는 조사", () => {
  assert.deepEqual([josa("백아", "은"), josa("린쉐", "을"), josa("장웨이", "이"), josa("설", "으로"), josa("왕", "로"), josa("왕", "를")], ["는", "를", "가", "로", "으로", "을"]);
});

test("구글 번역: 요청 모양과 결과", async () => {
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = [url, init.headers["x-goog-api-key"], JSON.parse(init.body)];
    return Response.json({ data: { translations: sent[2].q.map((q) => ({ translatedText: q.replace("条消息", "개의 메시지").replace("已选中", "선택한 ") })) } });
  };
  const { got } = await go([unit("alert(`已选中${n}条消息`)")]);
  assert.equal(sent[1], "k");
  assert.equal(sent[2].format, "html");
  assert.deepEqual(got["已选中⟦1⟧条消息"], ["선택한 ⟦1⟧개의 메시지", undefined]);
});

test("코드 자리를 잃어버리면 끊어서 다시 번역한다", async () => {
  globalThis.fetch = async (_, init) => Response.json({ data: { translations: JSON.parse(init.body).q.map((q) => ({ translatedText: q.includes("⟦") ? "자리 없음" : "조각" })) } });
  const { got } = await go([unit("alert(`已选中${n}条消息`)")]);
  assert.equal(got["已选中⟦1⟧条消息"][0], "조각⟦1⟧조각");
  assert.match(got["已选中⟦1⟧条消息"][1], /끊어/);
});

test("내장 번역기가 없으면 알려 준다", async () => {
  await assert.rejects(go([unit("alert('你好')")], [], { engine: "browser" }), /크롬/);
});

test("번역 사이트: 번호가 살아 있으면 번호로, 없으면 줄 순서로 맞춘다", () => {
  const us = run("a.js", "alert('你好');alert(`第${n}楼`);alert('再见')").units;
  const s = sheet(us, [], "ko");
  assert.equal(s.text, "[1] 你好\n[2] 第⟦1⟧楼\n[3] 再见");
  const a = readSheet(s.batch, "[1] 안녕\n[2] [1]층\n\n[3] 잘 가", "ko");
  assert.deepEqual(a.ok.map((x) => x[1]), ["안녕", "⟦1⟧층", "잘 가"]);
  const b = readSheet(s.batch, "안녕\n⟦1⟧층\n잘 가", "ko");
  assert.deepEqual(b.ok.map((x) => x[1]), ["안녕", "⟦1⟧층", "잘 가"]);
  assert.equal(readSheet(s.batch, "[1] 안녕\n[3] 잘 가", "ko").bad.length, 1);
});
