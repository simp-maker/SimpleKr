import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { openText } from "../src/card/document.js";
import { detect, useSource } from "../src/core/cjk.js";
import { judge } from "../src/core/english.js";
import { analyze, renamed, settleNames } from "../src/core/project.js";
import { check } from "../src/translate/check.js";
import { machineTranslate, wrap } from "../src/translate/machine.js";
import { PAIRS, namePrompt, systemPrompt } from "../src/translate/prompts.js";
import { buildRequest } from "../src/translate/runner.js";
import { fake, locks, put, run, srcs } from "./helpers.js";

afterEach(() => useSource("zh"));
const card = (book, extensions = {}, more = {}) => JSON.stringify({ spec: "chara_card_v3", data: { name: "x", character_book: { name: "World", entries: book.map(([comment, content, keys = []]) => ({ comment, content, keys, secondary_keys: [] })) }, extensions, ...more } });
const script = (content) => ({ tavern_helper: { scripts: [{ type: "script", name: "s", content, info: "", button: { buttons: [] } }] } });
const names = (name, text, want) => {
  const doc = openText(name, text);
  const res = analyze(doc);
  const { map, dropped } = settleNames(doc, res, new Map(Object.entries(want)), {}, new Set());
  const out = renamed(doc, res.sites, map);
  return { res, map, dropped, text: out.get(doc.fields[0]), get: (label, part) => out.get(doc.fields.find((f) => f.label === label && (!part || f.part === part))) };
};

describe("한국어 → 영어", () => {
  beforeEach(() => useSource("ko"));

  test("코드 자리, 이어 붙인 글, 잠글 말", () => {
    const code = "toastr.success(`${name}님, 메시지 ${n}개를 옮겼어요`); if (d.상태 === '정상') el.title = '지금 상태: 정상';";
    const r = run("a.js", code);
    assert.deepEqual(srcs(r), ["⟦1⟧님, 메시지 ⟦2⟧개를 옮겼어요", "지금 상태: 정상"]);
    assert.deepEqual(locks(r), ["정상"]);
    assert.deepEqual(run("a.js", code, fake).bad, []);
  });

  test("띄어 쓴 이름은 한 덩어리로 바꾸고 띄어쓰기를 살린다", () => {
    const r = names("c.json", card(
      [["[initvar]a", "백아:\n  현재 위치: 학교\n  호감도: 35"], ["규칙", "`백아.현재 위치` 갱신\n현재 위치가 바뀌면 호감도를 올린다\n<% if (getvar('stat_data.백아.호감도') > 3) { %>좋음<% } %>"]],
      { ...script("d.백아['현재 위치'] = '교회'; _.get(v, `stat_data.${k}.현재 위치`); d.호감도++"), regex_scripts: [{ scriptName: "r", findRegex: "/<상태창>【현재 위치】(.*)<\\/상태창>/g", replaceString: "<b>$1</b>" }] },
      { first_mes: "<상태창>【현재 위치】학교</상태창>" },
    ), { 백아: "Baek_A", "현재 위치": "Current Location", 호감도: "Affection", 상태창: "Status_Panel" });
    assert.deepEqual([...r.dropped], []);
    assert.equal(r.get("[initvar]a", "내용"), "Baek_A:\n  Current Location: 학교\n  Affection: 35");
    // 문장 속의 "현재 위치가", "호감도를"은 번역할 글이라 이름만 따로 바꾸지 않는다
    assert.equal(r.get("규칙", "내용"), "`Baek_A.Current Location` 갱신\n현재 위치가 바뀌면 호감도를 올린다\n<% if (getvar('stat_data.Baek_A.Affection') > 3) { %>좋음<% } %>");
    assert.equal(r.get("s", "코드"), "d.Baek_A['Current Location'] = '교회'; _.get(v, `stat_data.${k}.Current Location`); d.Affection++");
    assert.equal(r.get("r", "찾을 식"), "/<Status_Panel>【Current Location】(.*)<\\/Status_Panel>/g");
    assert.equal(r.get("첫 메시지"), "<Status_Panel>【Current Location】학교</Status_Panel>");
  });

  test("코드에 이미 있는 영어 이름과 겹치면 원문으로 둔다", () => {
    const r = names("a.js", "d.이름 = d.Name; d.나이", { 이름: "Name", 나이: "Age" });
    assert.equal(r.text, "d.이름 = d.Name; d.Age");
    assert.match(r.dropped.get("이름"), /이미/);
  });

  test("한글이 남은 번역은 거르고, 한자는 상관하지 않는다", () => {
    const u = run("a.js", "alert(`${n}번째 메시지`)").units[0];
    assert.equal(check(u, "Message ⟦1⟧", "en").error, undefined);
    assert.equal(check(u, "⟦1⟧번째 message", "en").error, "한국어가 남음");
    assert.deepEqual(check(run("a.js", "alert('백아(白娅)')").units[0], "Bai Ya (白娅)", "en"), {});
  });
});

describe("영어 → 한국어", () => {
  beforeEach(() => useSource("en"));

  test("화면에 나가는 글만 고르고 코드 낱말은 두고, 애매하면 잠가 둔다", () => {
    const code = `import x from 'some-module'; const a = { type: 'button', className: 'flex items-center', label: 'Save changes' };
      document.querySelector('.save button').addEventListener('click', go); if (e.key === 'Enter') el.style.display = 'none';
      toastr.success(\`\${n} messages saved\`); $('#box').html('<p class="big red">Hello there</p>'); const css = '.a { color: red; margin: 0 }';
      throw new Error('Cannot read the value'); const mode = 'Hard'; fetch('/api/items', { method: 'POST' }); x.font = '12px Times New Roman'; w = \`\${n}px\`;`;
    const r = run("a.js", code, (u) => (u.locked ? null : "한글 " + u.tokens.map((t) => t.tok).join("")));
    assert.deepEqual(srcs(r), ["Save changes", "⟦1⟧ messages saved", "Hello there"]);
    assert.deepEqual(locks(r), ["Hard"]);
    assert.deepEqual(r.bad, []);
    assert.ok(r.text.includes(`<p class="big red">한글 </p>`));
    assert.deepEqual(r.names, []);
  });

  test("글과 코드를 가른다", () => {
    for (const s of ["flex items-center gap-2", "0 0 10px rgba(0,0,0,.5)", "stat_data", "utf-8", "https://a.b/c.png", "background-color: red; width: 10px", '" class="x', "M0 0 L10 10"]) assert.notEqual(judge(s, true), "yes", s);
    for (const s of ["No items found", "Are you sure?", "Loading…", "<b>Name</b>"]) assert.equal(judge(s, false), "yes", s);
  });

  test("카드: 매크로와 별표, 주소, 끝에 오는 이름을 지킨다", () => {
    const r = run("c.json", card([["Forest", "A fight between {{char}} and {{user}}.\n![map](https://x.y/a.png)\nhttps://x.y/z", ["forest"]]], {}, { first_mes: "*She smiles at {{user}}.* \"Hi!\"\n{{setvar::mood::happy}}{{random::Good morning::Hello}}" }), (u) => "가 " + u.tokens.map((t) => t.tok).join(" "));
    assert.deepEqual(srcs(r), ["Good morning", "Hello", `*She smiles at {{user}}.* "Hi!"`, "World", "Forest", "A fight between {{char}} and {{user}}.", "![map](⟦1⟧)", "forest"]);
    assert.deepEqual(r.bad, []);
  });

  test("HTML: 아이콘 글자, 스크립트, 스타일은 두고 보이는 글만", () => {
    const html = `<style>.a{color:red}.b::after{content:"More"}</style><button title="Close window" class="btn close"><span class="material-icons">close</span>Close</button><script>const t = 'active'; if (b.textContent === 'Open') go('home')</script><button>Open</button>`;
    const r = run("a.html", html, fake);
    assert.deepEqual(srcs(r), ["More", "Close window", "Close"]);
    assert.deepEqual(r.bad, []);
    assert.equal(put("a.html", html, { Close: "닫기" }), html.replace(">Close<", ">닫기<"));
  });

  test("정규식이 찾는 표식은 지키되 낱말 속은 건드리지 않는다", () => {
    const r = run("c.json", card([["Status", "Time: morning\nLikes: cats"]], { regex_scripts: [{ scriptName: "r", findRegex: "/Time: (.*)|(?:hour)s: x/g", replaceString: "<b>Time $1</b>" }] }));
    const s = r.units.filter((u) => u.field.part === "내용").map((u) => u.src);
    assert.deepEqual(s, ["morning", "Likes: cats"]);
  });

  test("번역 검사", () => {
    const u = (s) => run("a.txt", s).units[0];
    assert.deepEqual(check(u("She has 10 HP left."), "HP가 10 남았다.", "ko"), {});
    assert.equal(check(u("She smiles at you warmly."), "She smiles at you warmly.", "ko").error, "영어가 남음");
    assert.ok(check(u("Discord"), "Discord", "ko").warn);
  });

  test("용어는 낱말 단위로 맞춘다", () => {
    const { units } = run("a.txt", "Alice also met Al.");
    const terms = [["Al", "앨"], ["alice", "앨리스"]];
    assert.equal(wrap(units[0], terms, "ko", false).text, "앨리스 also met 앨.");
    const ctx = { units, order: new Map([[units[0], 0]]), glossary: [["Al", "앨"], ["so", "그래서"]], card: "" };
    assert.deepEqual(JSON.parse(buildRequest(units, ctx)).glossary, { Al: "앨" });
  });

  test("기계번역에 원문 언어를 알려 준다", async () => {
    const real = globalThis.fetch;
    let sent;
    globalThis.fetch = async (_, init) => ((sent = JSON.parse(init.body)), Response.json({ data: { translations: [{ translatedText: "안녕하세요" }] } }));
    await machineTranslate({ engine: "google", key: "k" }, [], "ko", run("a.txt", "Hello there").units, { done() {}, fail() {}, progress() {} }, new AbortController().signal);
    globalThis.fetch = real;
    assert.deepEqual([sent.source, sent.target], ["en", "ko"]);
  });
});

test("번역 방향마다 지시문에 두 언어가 맞게 들어간다", () => {
  const lang = { zh: "Chinese", ko: "Korean", en: "English" };
  for (const pair of Object.keys(PAIRS)) {
    const [source, target] = pair.split("-");
    const set = { source, target, names: "auto", narration: "plain" };
    for (const text of [systemPrompt(set), namePrompt(set)]) {
      assert.doesNotMatch(text, /undefined/);
      assert.ok(text.includes(lang[source]) && text.includes(lang[target]));
      if (source !== "zh") assert.doesNotMatch(text, /[\u4e00-\u9fff]/);
    }
  }
});

test("파일의 언어를 알아본다", () => {
  assert.equal(detect(["她转过身，看着{{user}}。", "Name: x"]), "zh");
  assert.equal(detect(["그녀가 돌아서서 {{user}}를 봤다. OK"]), "ko");
  assert.equal(detect(["She turned around and looked at {{user}}.", "<div class='a b'>"]), "en");
  assert.equal(detect(["{{user}}"]), "");
});
