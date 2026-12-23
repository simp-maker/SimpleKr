import assert from "node:assert/strict";
import { test } from "node:test";
import { openText } from "../src/card/document.js";
import { analyze, bookName, renamed, settleNames } from "../src/core/project.js";
import { BOOK } from "../src/core/registry.js";
import { check } from "../src/translate/check.js";
import { locks, run, srcs } from "./helpers.js";

const card = (entries, { extensions = {}, book = "小红的世界", ...more } = {}) =>
  JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { name: book, entries: entries.map(([comment, content]) => ({ comment, content, keys: [], secondary_keys: [] })) }, extensions: { world: book, ...extensions }, ...more } });
const helper = (content) => ({ tavern_helper: { scripts: [{ type: "script", name: "s", content, info: "", button: { buttons: [] } }] } });
const names = (text, want) => {
  const doc = openText("c.json", text);
  const res = analyze(doc);
  const { map, dropped } = settleNames(doc, res, new Map(Object.entries(want)), {});
  const out = renamed(doc, res.sites, map);
  return { res, map, dropped, get: (label, part = "내용") => out.get(doc.fields.find((f) => f.label === label && f.part === part)) };
};

test("EJS: 출력하는 문장은 번역하고 변수와 비교 값은 잠근다", () => {
  const r = run("a.md", "<% const 心 = getvar('好感度'); if (心 > 3) { %>\n她很开心。\n<% } else { print('她很难过。') } %>\n<%= 心 > 5 ? '非常喜欢' : '一般般' %>\n<% injectPrompt('提示', '保持语气。') %><%# 注释 %>", (u) => (u.locked ? null : `가짜 "번역" 'x' \`y\` ${u.tokens.map((t) => t.tok).join("")}`));
  assert.deepEqual(srcs(r), ["她很开心。", "她很难过。", "非常喜欢", "一般般", "保持语气。"]);
  assert.deepEqual(locks(r), ["好感度", "提示"]);
  assert.deepEqual(r.bad, []);
});

test("EJS: 갈래가 바뀌는 곳에서 문장을 끊고, 조건문 순서가 바뀐 번역은 거른다", () => {
  const r = run("a.md", "<% if (a) { %>状态良好<% } else { %>状态不好<% } %>\n她<% if (a) { %>很<% } %>开心");
  assert.deepEqual(srcs(r), ["状态良好", "状态不好", "她⟦1⟧很⟦2⟧开心"]);
  const u = r.units.at(-1);
  assert.equal(check(u, "그녀는 ⟦1⟧아주 ⟦2⟧행복하다").error, undefined);
  assert.match(check(u, "그녀는 ⟦2⟧아주 ⟦1⟧행복하다").error, /순서/);
});

test("EJS: 번역문에 %> 가 있어도 태그가 끊기지 않는다", () => {
  const r = run("a.md", "<%= '确率' %>", () => "50%>");
  assert.equal(r.text, "<%= '50%\\>' %>");
});

test("Prompt Template: 꾸밈말, 초기 변수, JSON Patch", () => {
  const r = names(card([
    ["[InitialVariables]", '{"角色":{"地点":"学校"}}'],
    ["二", '@@initial_variables\n{"背包":{"金币":1}}'],
    ["三", "@@generate_before\n@@if getvar('角色.地点') === '学校'\n在学校。<% patchVariables('角色', [{op: 'replace', path: '/地点', value: '家'}]); getvar('背包')['金币'] %>"],
  ]), { 角色: "인물", 地点: "장소", 学校: "학교", 背包: "가방", 金币: "금화" });
  assert.deepEqual([...r.dropped], []);
  assert.equal(r.get("[InitialVariables]"), '{"인물":{"장소":"학교"}}');
  assert.equal(r.get("二"), '@@initial_variables\n{"가방":{"금화":1}}');
  assert.equal(r.get("三"), "@@generate_before\n@@if getvar('인물.장소') === '학교'\n在학교。<% patchVariables('인물', [{op: 'replace', path: '/장소', value: '家'}]); getvar('가방')['금화'] %>".replace("在학교", "在学校"));
});

test("이어 붙여 찾는 월드인포 제목은 제목도 조각도 그대로 둔다", () => {
  const r = names(card([["阶段_熟悉", "内容"], ["地图", "有地图"], ["主", "<% let 段 = x ? '熟悉' : '陌生'; %><%- await getwi('阶段_' + 段) %><% if (getvar('地图') === '熟悉') { %>好<% } %>"]]), { 熟悉: "친숙", 地图: "지도" });
  assert.deepEqual([...r.map], [["地图", "지도"]]);
  const title = (t) => r.res.units.find((u) => u.field.type === "comment" && u.src === t);
  assert.ok(title("阶段_熟悉").locked);
  assert.ok(!title("地图").locked); // 변수 이름과 같을 뿐 제목으로 찾지 않는다
});

test("채팅을 찾는 정규식 제목은 식만 이름표에 따라 바꾼다", () => {
  const r = names(card([["[GENERATE:REGEX:^(早安|你好)]", "对方在打招呼"], ["@INJECT regex='告白',role=system", "请回应"], ["@INJECT pos=1,role=system", "你是作家"]]), { 早安: "좋은 아침", 告白: "고백" });
  assert.equal(r.get("[GENERATE:REGEX:^(早安|你好)]", "제목"), "[GENERATE:REGEX:^(좋은 아침|你好)]");
  assert.equal(r.get("@INJECT regex='告白',role=system", "제목"), "@INJECT regex='고백',role=system");
  assert.ok(r.res.notes.some((n) => n.type === "chat"));
});

test("로어북 이름: 코드가 찾는 자리까지 같이 바꾸고, 확실하지 않으면 그대로 둔다", () => {
  const go = (extensions, more) => {
    const doc = openText("c.json", card([["一", "内容"]], { extensions, ...more }));
    const res = analyze(doc);
    if (!res.book.free) return res.book.why;
    const name = bookName(res.book.name, "샤오훙의 세계", { slash: res.book.slash });
    const out = renamed(doc, res.book.sites, new Map([[BOOK, name]]));
    return { name, code: out.get(doc.fields.find((f) => f.part === "코드")) };
  };
  assert.equal(go({}).name, "샤오훙의 세계");
  assert.equal(go(helper("const B = '小红的世界'; getLorebookEntries(B); toastr.info('已更新')")).code, "const B = '샤오훙의 세계'; getLorebookEntries(B); toastr.info('已更新')");
  assert.equal(go(helper("triggerSlash(`/setentryfield file=小红的世界 uid=0 field=content ${x}`)")).code, "triggerSlash(`/setentryfield file=샤오훙의_세계 uid=0 field=content ${x}`)");
  assert.match(go(helper("getWorldbook('小红的世界' + n)")), /확실하지/);
  assert.match(go(helper("import 'https://example.com/a.js'; f('你好')")), /속을 볼 수 없는/);
  assert.equal(bookName("世界", ""), "世界 [KR]");
  assert.equal(bookName("World", "World", { target: "en" }), "World [EN]");
  assert.equal(bookName("世界", "a: b/c?", { n: 3 }), "a b c (3)");
});
