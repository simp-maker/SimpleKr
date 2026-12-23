import assert from "node:assert/strict";
import { test } from "node:test";
import { openText } from "../src/card/document.js";
import { analyze, renamed, safeName, settleNames } from "../src/core/project.js";

const go = (name, text, want, force) => {
  const doc = openText(name, text);
  const res = analyze(doc);
  const { map, dropped } = settleNames(doc, res, new Map(Object.entries(want)), {}, new Set(force));
  const out = renamed(doc, res.sites, map);
  return { res, map, dropped, text: out.get(doc.fields[0]), get: (label, part) => out.get(doc.fields.find((f) => f.label === label && (!part || f.part === part))) };
};
const card = (book, extensions = {}, more = {}) => JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { name: "世界", entries: book.map(([comment, content, keys = []]) => ({ comment, content, keys, secondary_keys: [] })) }, extensions, ...more } });
const script = (content) => ({ tavern_helper: { scripts: [{ type: "script", name: "s", content, info: "", button: { buttons: [] } }] } });

test("변수 이름을 초기값, 규칙, EJS, 매크로, 스크립트, 상태창에서 한꺼번에 바꾼다", () => {
  const r = go("c.json", card(
    [["[initvar]a", "白娅:\n  依存度: 35\n  状态: 正常"], ["规则", "`白娅.依存度` 上升\n<% if (getvar('stat_data.白娅.依存度') > 3) { %>好<% } %>\n{{get_message_variable::stat_data.白娅.状态}}\n/白娅/依存度"]],
    { ...script("const {依存度, 状态: s = '正常'} = d.白娅; if (s === '正常') f({依存度}); _.get(v, `stat_data.${k}.依存度`); z.enum(['正常','受伤'])"), regex_scripts: [{ scriptName: "r", findRegex: "/<状态栏>【时间】(.*)<\\/状态栏>/g", replaceString: "<b data-k=\"依存度\">$1</b>" }] },
    { first_mes: "<状态栏>【时间】早</状态栏>" },
  ), { 白娅: "백아", 依存度: "의존도", 状态: "상태", 正常: "정상", 受伤: "부상", 状态栏: "상태창", 时间: "시간" });
  assert.deepEqual([...r.dropped], []);
  assert.equal(r.get("[initvar]a", "내용"), "백아:\n  의존도: 35\n  상태: 정상");
  assert.equal(r.get("规则", "내용"), "`백아.의존도` 上升\n<% if (getvar('stat_data.백아.의존도') > 3) { %>好<% } %>\n{{get_message_variable::stat_data.백아.상태}}\n/백아/의존도");
  assert.equal(r.get("s", "코드"), "const {의존도: 依存度, 상태: s = '정상'} = d.백아; if (s === '정상') f({의존도: 依存度}); _.get(v, `stat_data.${k}.의존도`); z.enum(['정상','부상'])");
  assert.equal(r.get("r", "찾을 식"), "/<상태창>【시간】(.*)<\\/상태창>/g");
  assert.equal(r.get("r", "바꿀 내용"), '<b data-k="의존도">$1</b>');
  assert.equal(r.get("첫 메시지"), "<상태창>【시간】早</상태창>");
});

test("월드인포 이름과 제목, 화면 요소, 전역 함수, 조각은 바꾸지 않는다", () => {
  const code = "getwi('世界', '教堂'); d.教堂 = 1; $('.按钮'); d.按钮 = 1; 打开(); d.打开 = 1; d['技能' + i]; d.技能1; d.好感 = 1; x.includes('手机'); d.手机壳";
  const names = ["世界", "教堂", "按钮", "打开", "技能", "技能1", "好感", "手机壳"];
  const r = go("c.json", card([["教堂", "内容"]], script(code)), Object.fromEntries(names.map((n, i) => [n, "이름" + i])));
  // 제목 "教堂"은 그대로 두고, 이름만 같은 변수는 바꾼다
  assert.deepEqual([...r.map.keys()], ["教堂", "好感"]);
  assert.equal(r.get("s", "코드"), code.replace("d.教堂", "d.이름1").replace("d.好感", "d.이름6"));
  assert.equal(r.get("教堂", "제목"), "教堂");
  const same = go("c.json", card([["教堂", "内容"]], script("(await getWorldbook('世界')).find(e => e.name === '教堂'); d.教堂 = 1")), { 教堂: "성당" });
  assert.match(same.dropped.get("教堂"), /월드인포/);
});

test("조각으로 막힌 이름은 사용자가 풀 수 있다", () => {
  const code = "x.includes('手机'); d.手机壳";
  assert.equal(go("a.js", code, { 手机壳: "폰케이스" }).text, code);
  assert.equal(go("a.js", code, { 手机壳: "폰케이스" }, ["手机壳"]).text, "x.includes('手机'); d.폰케이스");
});

test("번역이 겹치거나 코드에 못 쓰는 글자면 원문으로 둔다", () => {
  const r = go("a.js", "d.描述; d.说明; d.状态; d.OK", { 描述: "설명", 说明: "설명", 状态: "현재 상태" });
  assert.equal(r.text, "d.설명; d.说明; d.状态; d.OK");
  assert.equal(safeName("현재 상태!"), "현재_상태");
});

test("화면 글자와 비교하는 말은 화면 쪽도 같이 바꾼다", () => {
  const r = go("a.html", "<button>展开</button><script>if (b.textContent === '展开') b.textContent = '收起'; else if (b.textContent === '收起') b.textContent = '展开'</script>", { 展开: "펼치기", 收起: "접기" });
  assert.equal(r.text, "<button>펼치기</button><script>if (b.textContent === '펼치기') b.textContent = '접기'; else if (b.textContent === '접기') b.textContent = '펼치기'</script>");
});

test("외부 스크립트를 쓰는 카드는 표시된다", () => {
  assert.equal(go("c.json", card([], script("import 'https://a.b/card/数据.js'")), {}).res.remote, true);
  assert.equal(go("c.json", card([], script("import 'https://a.b/MagVarUpdate/bundle.js'")), {}).res.remote, false);
});
