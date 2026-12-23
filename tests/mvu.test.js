import assert from "node:assert/strict";
import { test } from "node:test";
import { exportDoc, openText } from "../src/card/document.js";
import { analyze, buildField, renamed, settleNames, verifyField } from "../src/core/project.js";

const card = (entries, { scripts = [], ...more } = {}) =>
  JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { name: "书", entries: entries.map(([comment, content, keys = [], secondary_keys = [], selectiveLogic = 0]) => ({ comment, content, keys, secondary_keys, extensions: { selectiveLogic } })) }, extensions: { tavern_helper: { scripts: scripts.map((content) => ({ type: "script", name: "s", content, info: "", button: { buttons: [] } })) } }, ...more } });
/** 이름은 want 대로, 문장은 «원문» 꼴로 바꾼 결과 */
function go(text, want = {}) {
  const doc = openText("c.json", text);
  const res = analyze(doc);
  const { map, dropped } = settleNames(doc, res, new Map(Object.entries(want)), {});
  const base = renamed(doc, res.sites, map);
  const out = new Map();
  for (const f of doc.fields) {
    const items = [...res.units.filter((u) => u.field === f), ...res.sites.filter((s) => s.field === f && map.has(s.name))];
    out.set(f, buildField(f, items, (u) => (u.name ? map.get(u.name) : u.locked ? null : `«${u.src}»`)));
    assert.equal(verifyField(f, out.get(f), base.get(f)), null);
  }
  return { doc, res, map, dropped, out, get: (label, part = "내용") => out.get(doc.fields.find((f) => f.label === label && (f.part || "내용") === part)) };
}

test("MVU: 인사말 속 초기값, 명령, JSON Patch는 변수 이름을 맞추고 값만 번역한다", () => {
  const r = go(card([["[initvar]", "白娅:\n  依存度: 35\n  状态: 正常"]], { first_mes: "她来了。\n<UpdateVariable>\n<initvar>\n白娅:\n  依存度: 60\n  状态: 有点累\n</initvar>\n_.set('白娅.依存度', 35, 10);//她讨厌你\n<JSONPatch>\n[{ \"op\": \"insert\", \"path\": \"/白娅/状态\", \"value\": \"很\\\"累\\\"\" }]\n</JSONPatch>\n</UpdateVariable>" }), { 白娅: "백아", 依存度: "의존도", 状态: "상태" });
  assert.equal(r.get("첫 메시지"), "«她来了。»\n<UpdateVariable>\n<initvar>\n백아:\n  의존도: 60\n  상태: «有点累»\n</initvar>\n_.set('백아.의존도', 35, 10);//«她讨厌你»\n<JSONPatch>\n[{ \"op\": \"insert\", \"path\": \"/백아/상태\", \"value\": \"«很\\\"累\\\"»\" }]\n</JSONPatch>\n</UpdateVariable>");
});

test("MVU: 코드 문자열 안의 명령과 기본값, 갈래 이름", () => {
  const r = go(card([["规则", "变量更新规则:\n  着装.${上装|下装}:\n    check:\n      - 如果自我评价为'待评价'就更新"]], { scripts: ["Mvu.parseMessage(\"_.set('着装.上装', 1); // 强制修改\", d); z.object({上装: z.string(), 自我评价: z.string().prefault('待评价'), 备注: z.string().prefault('这个人还没有写任何备注。')})"] }), { 着装: "옷", 上装: "상의", 下装: "하의", 待评价: "미평가", 自我评价: "자기평가" });
  assert.match(r.get("s", "코드"), /"_\.set\('옷\.상의', 1\); \/\/ «强制修改»"/);
  assert.match(r.get("s", "코드"), /prefault\('미평가'\).*prefault\('«这个人还没有写任何备注。»'\)/);
  assert.match(r.get("规则"), /옷\.\$\{상의\|하의\}:/);
  assert.match(r.get("规则"), /'미평가'/);
});

test("injectPrompts로 켜는 키워드는 원문으로 두고, 진짜 프롬프트는 번역한다", async () => {
  const code = `let c = '白娅阶段'; if (a) { c += '一'; } else { c += '二'; }
const NAMES = { x: '事件甲' }; const pick = () => a ? '事件乙' : '事件丙';
injectPrompts([{ id: 'a', content: c, position: 'none' }, { id: 'b', content: NAMES[k], should_scan: true }, { id: 'c', content: pick() }, { id: 'd', content: \`依存度=\${v}\` }, { id: 'e', content: '白娅很生气，请描写她。', position: 'in_chat' }]);`;
  const r = go(card([["1", "x", ["白娅阶段一"]], ["2", "x", ["事件甲", "事件乙", "事件丙"]], ["3", "x", ["/依存度=\\d$/"]], ["4", "x", ["白娅"], ["事件甲", "学校"], 3]], { scripts: [code] }));
  assert.equal(r.get("s", "코드"), code.replace("白娅很生气，请描写她。", "«白娅很生气，请描写她。»"));
  assert.ok(!r.res.notes.some((n) => n.type === "keyregex"));
  for (const keepKeys of [true, false]) {
    const e = JSON.parse(new TextDecoder().decode(await exportDoc(r.doc, (f) => r.out.get(f), { keepKeys, usedKeys: r.res.reg.usedKeys }))).data.character_book.entries;
    assert.ok(e[0].keys.includes("白娅阶段一") && e[1].keys.includes("事件乙"));
    // 모두 맞아야 하는 보조 키워드에는 원문과 번역을 함께 넣지 않는다
    assert.deepEqual(e[3].secondary_keys, ["事件甲", "«学校»"]);
  }
});

test("MVU 설정 항목은 그대로 두고, 그 정규식이 고르는 제목도 지킨다", () => {
  const conf = '{"额外模型解析配置":{"世界书条目黑名单正则":"^天气.*"}}';
  const r = go(card([["[config_override]", conf], ["天气说明", "内容"], ["地图", "内容"]]), { 天气: "날씨" });
  assert.equal(r.get("[config_override]"), conf);
  assert.equal(r.get("天气说明", "제목"), "天气说明");
  assert.equal(r.get("地图", "제목"), "«地图»");
});

test("상태창 코드 안의 _.set 호출은 글이 아니라 코드로 읽는다", () => {
  const r = go(card([["[initvar]", "白娅:\n  依存度: 35"]], { first_mes: "<body><div>状态</div><script>const f = () => {\n_.set(d, 'stat_data.白娅.依存度', 1);\n}</script></body>\n说明 `<initvar>` 和 `<initvar></initvar>` 块" }), { 白娅: "백아", 依存度: "의존도" });
  assert.equal(r.res.notes.length, 0);
  assert.match(r.get("첫 메시지"), /_\.set\(d, 'stat_data\.백아\.의존도', 1\)/);
});

test("버튼 이름처럼 이름으로도 쓰고 주입 글에도 넣는 말은 이름으로 다룬다", () => {
  const code = "const B = [{ name: '重演楼层' }]; B.map((b) => eventOn(getButtonEvent(b.name), f)); injectPrompts([{ content: b.name }]);";
  const r = analyze(openText("a.js", code));
  assert.deepEqual(r.units.map((u) => [u.src, u.locked]), [["重演楼层", true]]);
});

test("소스맵 사본은 무시하고, 읽지 못한 코드는 그 안의 낱말만 지킨다", () => {
  const vue = "<script setup lang=\"ts\">\nconst p = defineProps<{ 标题: string }>();\n</script><template>{{ p.标题 }} 隐藏文字</template>";
  const code = `const css = { version: 3, sources: ['a.vue'], names: [], sourcesContent: [${JSON.stringify(vue)}] }; d.标题 = 1; d.状态 = 2; alert('你好');`;
  const r = go(card([["规则", "变量更新"]], { scripts: [code] }), { 标题: "제목", 状态: "상태" });
  assert.equal(r.res.remote, false);
  assert.ok(r.res.book.free);
  assert.deepEqual([...r.map.keys()], ["标题", "状态"]);
  assert.ok(r.get("s", "코드").includes(JSON.stringify(vue)));
  const bad = go(card([["标题", "x"]], { scripts: ["d.状态 = 1;"], first_mes: "<script>const a: string = d.标题;</script>" }), { 标题: "제목", 状态: "상태" });
  assert.deepEqual([...bad.map.keys()], ["状态"]);
  assert.equal(bad.get("标题", "제목"), "标题");
});

test("문자열로 든 스크립트와 String.raw 글도 카드와 같은 이름으로 바꾼다", () => {
  const inner = "/** 数据契约 */\nexport const Schema = z.object({\n  世界: z.object({\n    状态: z.enum(['直播', '日常']).prefault('日常'),\n  }),\n});\nconst x = 1;\nregisterMvuSchema(Schema);\n";
  const rule = "Keep 世界.状态 consistent.\n发送者 is 我 or the speaker.\n";
  const code = `const S = ${JSON.stringify(inner)}; const R = String.raw\`${rule}${"Do not repeat the update in the same reply.\n".repeat(8)}\`; const T = String.raw\`<更新>\\s*(.*)</更新>\`; if (m.stat_data.发送者 === '我') f(S, R, T);`;
  const r = go(card([["[initvar]", "世界:\n  状态: 日常"], ["规则", "变量更新规则 <% %>\n" + rule]], { scripts: [code, inner] }), { 世界: "World", 状态: "State", 直播: "Live", 日常: "Daily", 我: "me", 发送者: "Sender", 更新: "Update" });
  const out = r.out.get(r.doc.fields.filter((f) => f.part === "코드")[0]);
  assert.ok(out.includes("World: z.object({\\n    State: z.enum(['Live', 'Daily']).prefault('Daily')"));
  assert.match(out, /Keep World\.State|World\.State/);
  assert.match(out, /Sender[^\n]* is [^\n]*me /);
  assert.match(r.get("规则"), /Sender[^\n]* is [^\n]*me /);
  assert.ok(out.includes("<Update>\\s*(.*)</Update>"));
  assert.equal(r.get("[initvar]"), "World:\n  State: Daily");
});
