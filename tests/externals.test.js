import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { exportDoc, openText } from "../src/card/document.js";
import { addExternal, embedAll, findRefs, listExternals, removeExternal, standalone } from "../src/card/externals.js";
import { analyze, renamed, settleNames } from "../src/core/project.js";

const U = "https://a.b/card/变量/index.js";
const script = (content, more = {}) => ({ type: "script", name: "s", id: "1", enabled: true, content, info: "", button: { buttons: [] }, data: {}, ...more });
const cardOf = (scripts, regex = [], book = []) => openText("c.json", JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { entries: book }, extensions: { tavern_helper: { scripts }, regex_scripts: regex } } }));
/** 카드에 넣은 코드를 도로 꺼낸다 */
const unzip = async (s) => {
  const z = /"(H4sI[\w+/=]+)"/.exec(s)[1];
  return new Response(new Blob([Buffer.from(z, "base64")]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
};

test("외부 주소를 부르는 자리를 찾는다", () => {
  const how = (s, t = "js") => findRefs(s, t).map((r) => [r.how, r.url]);
  assert.deepEqual(how(`import '${U}'; import a, {b as c} from "https://x.y/z.js"; import './안됨.js'; const u = 'https://a.b/그냥글.js'`), [["import", U], ["import", "https://x.y/z.js"]]);
  assert.deepEqual(how(`<body><script>$('body').load('https://a.b/c.html')</script><script type="module" src="//a.b/d.js"></script><script src="local.js"></script></body>`, "text"), [["load", "https://a.b/c.html"], ["script", "//a.b/d.js"]]);
});

test("내려받은 코드의 상대 주소를 전체 주소로 바꾼다", () => {
  assert.equal(
    standalone("import{a}from'./util.js';export*from'../x.js';import(`./y.js`);f(import.meta.url,'./글.js');\n//# sourceMappingURL=index.js.map", U, "js"),
    `import{a}from"https://a.b/card/%E5%8F%98%E9%87%8F/util.js";export*from"https://a.b/card/x.js";import("https://a.b/card/%E5%8F%98%E9%87%8F/y.js");f("${U}",'./글.js');\n`,
  );
});

test("가져온 코드는 카드와 함께 이름을 통일하고, 저장할 때 카드 안에 들어간다", async () => {
  const doc = cardOf([script(`import '${U}'`)], [{ scriptName: "r", findRegex: "a", replaceString: "```\n<body><script>\n$('body').load('https://a.b/s.html')\n</script></body>\n```" }], [{ keys: [], comment: "[initvar]", content: "好感度: 1" }]);
  assert.equal(analyze(doc).remote, true);
  assert.equal(analyze(doc).names[0].name, "好感度");
  for (const r of listExternals(doc)) addExternal(doc, r, r.how === "load" ? "<b>{{user}} $1</b><script type=module>f(d.好感度)</script>" : "z.object({好感度: z.number()}); alert('你好$1')");
  const res = analyze(doc);
  assert.equal(res.remote, false);
  assert.ok(res.units.some((u) => u.src === "你好$1"));
  const { map } = settleNames(doc, res, new Map([["好感度", "호감도"]]));
  const final = renamed(doc, res.sites, map);
  const info = await embedAll(doc, final);
  assert.equal(info.count, 2);
  const out = JSON.parse(new TextDecoder().decode(await exportDoc(doc, (f) => final.get(f), { keepKeys: true })));
  const x = out.data.extensions;
  assert.doesNotMatch(JSON.stringify(x), /import '|\.load\(/);
  assert.equal(await unzip(x.tavern_helper.scripts[0].content), "z.object({호감도: z.number()}); alert('你好$1')");
  assert.equal(await unzip(x.regex_scripts[0].replaceString), "<b>{{user}} $1</b><script type=module>f(d.호감도)</script>");
  // 실리태번이 매크로나 정규식 그룹으로 볼 글자가 새로 생기지 않는다
  assert.doesNotMatch(x.regex_scripts[0].replaceString.replace("$('body')", ""), /\$[\d<&]|\{\{/);
  assert.equal(out.data.character_book.entries[0].content, "호감도: 1");
});

test("다른 주소로 바꾸기와 빼기", async () => {
  const doc = cardOf([script(`import '${U}'`)]);
  addExternal(doc, listExternals(doc)[0], "f()");
  doc.externals.get(U).newUrl = "https://my.site/x.js";
  let final = new Map(doc.fields.map((f) => [f, f.text]));
  await embedAll(doc, final);
  assert.equal(final.get(doc.fields.find((f) => f.type === "js" && !f.external)), 'import "https://my.site/x.js"');
  removeExternal(doc, U);
  assert.equal(doc.fields.some((f) => f.external), false);
  final = new Map(doc.fields.map((f) => [f, f.text]));
  assert.equal((await embedAll(doc, final)).count, 0);
});

test("자동 업데이트 스크립트는 저장본에서만 끈다", async () => {
  const doc = cardOf([script("import 'https://a.b/自动更新角色卡/index.js'"), script("f()")]);
  assert.equal(analyze(doc).remote, false);
  const save = async (o) => JSON.parse(new TextDecoder().decode(await exportDoc(doc, (f) => f.text, { keepKeys: true, ...o }))).data.extensions.tavern_helper.scripts.map((s) => s.enabled);
  assert.deepEqual(await save({}), [false, true]);
  assert.deepEqual(await save({ stopUpdaters: false }), [true, true]);
});

test("난독화된 코드를 가져오면 이름은 원문으로 둔다", () => {
  const doc = cardOf([script(`import '${U}'`)]);
  addExternal(doc, listExternals(doc)[0], "var _0xabcd1=['正常'];" + "_0xabcd1[0];".repeat(60));
  assert.equal(analyze(doc).remote, true);
});

test("【【…】】 키워드는 월드인포에 없어도 번역하지 않는다", () => {
  assert.equal(analyze(cardOf([script("f({content:'【【事件】】'})")])).units.filter((u) => !u.locked).length, 0);
});
