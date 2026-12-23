import assert from "node:assert/strict";
import { test } from "node:test";
import { exportDoc, openText } from "../src/card/document.js";
import { analyze, buildField } from "../src/core/project.js";
import { fake, locks, put, run, srcs } from "./helpers.js";

test("템플릿 문자열: 문장 전체를 보내고 ${식}의 자리를 옮길 수 있다", () => {
  const code = "toastr.success(`将选中的${n}条消息移动到第${m}楼之前`);";
  assert.deepEqual(srcs(run("a.js", code)), ["将选中的⟦1⟧条消息移动到第⟦2⟧楼之前"]);
  assert.equal(put("a.js", code, { "将选中的⟦1⟧条消息移动到第⟦2⟧楼之前": "⟦2⟧번째 메시지 앞으로 ⟦1⟧개 이동" }), "toastr.success(`${m}번째 메시지 앞으로 ${n}개 이동`);");
});

test("이어 붙인 문자열도 한 문장으로 본다", () => {
  const code = "x.textContent='已选中' + (n+1) + '条，共' + t + '条';";
  assert.deepEqual(srcs(run("a.js", code)), ["已选中⟦1⟧条，共⟦2⟧条"]);
  assert.equal(put("a.js", code, { "已选中⟦1⟧条，共⟦2⟧条": "모두 ⟦2⟧개 중 ⟦1⟧개 '선택'" }), "x.textContent='모두 ' + t + '개 중 ' + (n+1) + '개 \\'선택\\'';");
});

test("코드가 이름으로 쓰는 말은 잠근다", () => {
  const r = run("a.js", "if (d.状态 === '正常') { el.title = '当前状态：正常'; } const S=['力量','敏捷']; S.forEach(k => show(data[k])); function f(k){ return data[k] } f('智力'); _.set(v, '角色.好感度', 1); $('.状态栏').html('<b title=\"查看\">好感</b>');");
  assert.deepEqual(srcs(r), ["当前状态：正常", "查看", "好感"]);
  assert.deepEqual(locks(r), ["正常", "力量", "敏捷", "智力", "角色.好感度", ".状态栏"]);
  assert.deepEqual(r.bad, []);
});

test("배열의 짝에서 이름 쪽만 잠근다", () => {
  const r = run("a.js", "const T=[['体力','❤️ 体力值']]; for (const [k,l] of T) g(data[k], l)");
  assert.deepEqual([srcs(r), locks(r)], [["❤️ 体力值"], ["体力"]]);
});

test("HTML: 태그를 사이에 둔 문장은 합치고, 나란한 칸은 나눈다", () => {
  const r = run("a.html", "<p>他是<b>魔王</b>的儿子（养子），住在{{char}}家里。</p><span>时间</span><span>$1</span>");
  assert.deepEqual(srcs(r), ["他是⟦1⟧魔王⟦2⟧的儿子（养子），住在{{char}}家里。", "时间"]);
});

test("HTML 안의 onclick 안의 문자열까지 알맞게 되돌린다", () => {
  const code = `<div onclick="alert('你好，&quot;世界&quot;')">确定</div>`;
  assert.equal(put("a.html", code, { '你好，"世界"': `안녕, "세상" 'ok'` }), `<div onclick="alert('안녕, &quot;세상&quot; \\'ok\\'')">确定</div>`);
});

test("매크로와 EJS가 섞인 스크립트를 파싱한다", () => {
  const r = run("a.html", "<div>标题</div><script>const a='你好'; const d = {{get_message_variable::stat_data.角色}}; <% if (getvar('好感度') > 1) { %>f('世界')<% } %></script>");
  assert.deepEqual(srcs(r), ["标题", "你好", "世界"]);
  assert.ok(r.reg.has("好感度") && r.reg.has("角色"));
  assert.equal(r.notes.length, 0);
  assert.deepEqual(r.bad, []);
});

test("【…】 꼴의 키워드를 코드가 부르면 그 문자열은 번역하지 않는다", () => {
  const r = run("c.json", JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { entries: [{ keys: ["【【事件】】"], secondary_keys: [], comment: "", content: "内容" }] }, extensions: { tavern_helper: { scripts: [{ type: "script", name: "s", content: "f({content:'【【事件】】', title:'事件发生'})", info: "", button: { buttons: [] } }] } } } }));
  assert.deepEqual(srcs(r), ["内容", "【【事件】】", "事件发生"]);
  assert.ok(r.reg.usedKeys.has("【【事件】】"));
});

test("CSS는 content만 번역한다", () => {
  const r = run("a.css", '.状态栏::before{content:"提示：";font-family:"楷体"}');
  assert.deepEqual(srcs(r), ["提示："]);
});

test("random과 setvar 매크로 안의 글은 번역하고 변수 이름은 둔다", () => {
  const r = run("a.txt", "{{random::你好::再见}}\n{{setvar::风格::用细腻的文笔描写{{char}}}}", (u) => "글 " + u.tokens.map((t) => t.tok).join(""));
  assert.equal(r.text, "{{random::글 ::글 }}\n{{setvar::风格::글 {{char}}}}");
});

const card = (data) => JSON.stringify({ spec: "chara_card_v2", spec_version: "2.0", name: data.name, first_mes: data.first_mes, data: { extensions: {}, ...data } });

test("카드: 변수 초기값은 이름을 잠그고, 다른 칸의 경로와 정규식 표식도 지킨다", () => {
  const text = card({
    name: "白娅",
    first_mes: "你好。\n【时间】早上",
    character_book: {
      entries: [
        { keys: ["白娅"], secondary_keys: [], comment: "[initvar]初始变量", content: "白娅:\n  依存度: 35 # 初始\n  心情: 平静: 但不安\n  描述: '她说''好'''" },
        { keys: [], secondary_keys: [], comment: "[mvu_update]规则", content: "白娅:\n  依存度:\n    - 根据白娅的反应调整 `白娅.依存度`\n/白娅/依存度" },
      ],
    },
    extensions: { regex_scripts: [{ scriptName: "时间栏", findRegex: "/【时间】(.*)/g", replaceString: "<b>时间：$1</b>" }] },
  });
  const r = run("c.json", text, (u) => (u.locked ? null : "가: 나 " + u.tokens.map((t) => t.tok).join(" ")));
  const get = (label, part) => r.out.find((o) => o.f.label === label && (o.f.part || "") === part).text;
  assert.equal(get("[initvar]初始变量", "내용"), `白娅:\n  依存度: 35 # 가: 나 \n  心情: "가: 나 "\n  描述: '가: 나 '`);
  const rule = get("[mvu_update]规则", "내용");
  assert.match(rule, /^白娅:\n {2}依存度:\n/);
  assert.match(rule, /白娅\.依存度/);
  assert.match(rule, /\n\/白娅\/依存度$/);
  assert.match(get("첫 메시지", ""), /【时间】/);
  assert.match(get("时间栏", "바꿀 내용"), /^<b>.*\$1.*<\/b>$/);
  assert.equal(r.out.find((o) => o.f.type === "regex").text, "/【时间】(.*)/g");
  assert.deepEqual(r.bad, []);
});

test("카드 저장: 키워드는 중국어를 함께 남기고, 겹치는 옛 칸도 같이 바꾼다", async () => {
  const doc = openText("c.json", card({ name: "白娅", first_mes: "你好", character_book: { entries: [{ keys: ["教堂"], secondary_keys: ["夜晚"], selectiveLogic: 3, comment: "", content: "" }] } }));
  const { units } = analyze(doc);
  const map = { 白娅: "백아", 你好: "안녕", 教堂: "성당, 교회", 夜晚: "밤" };
  const before = JSON.stringify(doc.root);
  const out = JSON.parse(new TextDecoder().decode(await exportDoc(doc, (f) => buildField(f, units.filter((u) => u.field === f), (u) => map[u.src]), { keepKeys: true })));
  assert.equal(out.name, "백아");
  assert.equal(out.first_mes, "안녕");
  assert.deepEqual(out.data.character_book.entries[0].keys, ["성당", "교회", "教堂"]);
  assert.deepEqual(out.data.character_book.entries[0].secondary_keys, ["밤"]);
  assert.equal(JSON.stringify(doc.root), before);
});

test("스크립트 버튼: 코드가 눈앞에서 찾으면 양쪽을 같이, 외부 코드면 그대로", () => {
  const mk = (content) => JSON.stringify({ type: "script", name: "s", id: "1", content, info: "", button: { buttons: [{ name: "刷新", visible: true }] } });
  const a = run("s.json", mk("eventOn(getButtonEvent('刷新'), () => toastr.info('已刷新'))"), (u) => (u.locked ? null : { 刷新: "새로고침", 已刷新: "새로고침했어요" }[u.src]));
  assert.equal(a.out.find((o) => o.f.type === "js").text, "eventOn(getButtonEvent('새로고침'), () => toastr.info('새로고침했어요'))");
  assert.equal(a.out.at(-1).text, "새로고침");
  assert.equal(run("s.json", mk("import 'https://x.y/z.js'")).out.at(-1).text, "刷新");
});

test("문법을 깨뜨리는 번역문이 들어와도 뼈대가 그대로다", () => {
  for (const [n, s] of [
    ["a.js", "const a='你好', b=\"世界\", c=`你${x}好`; el.innerHTML='<p>内容</p>'"],
    ["a.html", "<div title='提示' onclick=\"f('你好')\">文字<script>g('你好')</script><style>a{content:'字'}</style></div>"],
  ]) assert.deepEqual(run(n, s, fake).bad, []);
});

test("Vue 화면 틀: {{ 식 }} 과 코드 속성에서는 문자열만 번역한다", () => {
  const code = "createApp({ template: `<p :class=\"{ '已读': x }\" @click=\"tab = '首页'; toast('已保存')\" v-if=\"tab === '首页'\">♡ {{ (post.点赞 ?? []).join('、') || '赞' }} 共 {{ n }} 条</p>` })";
  const r = run("a.js", code, (u) => (u.locked ? null : "좋\"'}}" + u.tokens.map((t) => t.tok).join("")));
  assert.deepEqual(srcs(r), ["赞", "已保存", "共 ⟦1⟧ 条"]);
  assert.ok(r.text.includes("|| '좋\"\\\\'}\\\\}' }}"));
  assert.deepEqual(r.bad, []);
  assert.ok(r.names.some((w) => w.name === "点赞" && !w.block));
});
