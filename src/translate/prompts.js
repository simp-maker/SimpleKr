// 번역 지시문. 모델은 문장 전체를 받고, 코드가 들어갈 자리는 ⟦번호⟧로만 본다.
// 언어 짝(원문 → 번역)마다 주의할 점이 달라서 LANG(번역 언어)과 PAIR(짝)로 나눈다.

export const TARGETS = { ko: "한국어", en: "영어" };
export const PAIRS = { "zh-ko": "중국어 → 한국어", "zh-en": "중국어 → 영어", "ko-en": "한국어 → 영어", "en-ko": "영어 → 한국어" };

export const NAME_STYLES = {
  pinyin: ["중국어 발음 (张伟 → 장웨이)", "Chinese personal and place names: transcribe the Mandarin pronunciation by the Korean 외래어 표기법 (张伟 → 장웨이, 林雪 → 린쉐)."],
  hanja: ["한자음 (张伟 → 장위)", "Chinese personal and place names: use the Sino-Korean reading of the characters (张伟 → 장위, 林月如 → 임월여, 青云山 → 청운산)."],
  auto: ["카드 배경에 맞게", "Chinese personal and place names: use the Sino-Korean reading for historical, wuxia, xianxia or court settings (青云山 → 청운산), and the Mandarin pronunciation by 외래어 표기법 for modern settings (张伟 → 장웨이). Decide once from the card and never mix."],
};

const FROM = { zh: "Chinese", ko: "Korean", en: "English" };

const LANG = {
  ko: {
    lang: "Korean",
    feel: "Korean readers must feel the text was written in Korean from the start.",
    order: "Korean word order",
    names: `{{user}}/{{char}}/<user> are people's names: attach particles as if the name ends in a vowel ({{user}}는, {{char}}가, <user>를).`,
    kinds: (o) => `- story: novel prose and dialogue. Narration in ${o.narration === "polite" ? "해요체/합니다체 (~했어요, ~했습니다)" : "plain past style (~다, ~했다)"}. Dialogue follows each speaker's age, relation and personality; keep the speech level consistent for the same speaker. Keep the rhythm and imagery.
- prompt: settings and instructions read by an AI. Short, exact, no loss of conditions. Lists stay lists: end items with nouns or ~함/~음, instructions with ~할 것/~한다.
- ui: buttons, labels, notices. As short as a real Korean app. Labels are nouns (설정, 저장, 호감도); notices use ~해요/~했어요 or ~습니다, one style throughout.
- value: a variable's value shown on a status panel. Same length and form as the source.
- title: a name in a management list. Short noun phrase. Keep bracket marks.
- key: a trigger word matched against Korean chat. Give the word a Korean user would actually type; when there are common variants, separate them with commas.`,
    glossary: "use its Korean form every time, and only change particles around it",
  },
  en: {
    lang: "English",
    feel: "English readers must feel the text was written in English from the start.",
    order: "English word order",
    names: `{{user}}/{{char}}/<user> are people's names: use them as names ({{user}}'s, to {{char}}).`,
    kinds: () => `- story: novel prose and dialogue. Narration in past tense unless the source is clearly in present scene directions. Dialogue follows each speaker's age, relation and personality, with contractions where natural. Keep the rhythm and imagery.
- prompt: settings and instructions read by an AI. Short, exact, no loss of conditions. Lists stay lists; instructions use the imperative.
- ui: buttons, labels, notices. As short as a real app. Labels in sentence case (Settings, Save, Affection).
- value: a variable's value shown on a status panel. Same length and form as the source.
- title: a name in a management list. Short noun phrase. Keep bracket marks.
- key: a trigger word matched against English chat. Give the word a user would actually type, lower case unless it is a name; when there are common variants, separate them with commas.`,
    glossary: "use its English form every time, changing only inflection",
  },
};

const PAIR = {
  "zh-ko": {
    who: "a Korean localizer who translates Chinese role-play cards for SillyTavern (酒馆)",
    quality: `- Read the whole sentence, then write it again in Korean word order (subject, object, verb). Never follow the Chinese order word by word.
- Drop pronouns 他/她/它/你/我 where Korean leaves them out, or use the name or 그/그녀 sparingly. Drop 一个, 一种, 的, 着, 了 rather than translating them.
- 把/被/使/让, 进行+verb, 对…进行, 通过, 作为, 以及 → natural Korean verbs. Avoid "~에 대해 진행하다", "~되어지다", "~하는 것이 가능하다", "하나의", "~의 ~의 ~".
- 成语 and four-character phrases → a Korean expression with the same feeling, not a character-by-character reading. Do not leave Sino-Korean words that Koreans do not use.
- Use Korean punctuation (. , ? ! :), not 。，？！：.
- No Chinese characters in the output.`,
    people: (set) => `${NAME_STYLES[set.names][1]} Japanese or Western names written in Chinese characters → the original pronunciation in Korean (莉莉丝 → 릴리스, 田中 → 다나카).`,
    examples: [
      ["将选中的⟦1⟧条消息移动到第⟦2⟧楼之前", "선택한 메시지 ⟦1⟧개를 ⟦2⟧번째 메시지 앞으로 이동"],
      ["他是⟦1⟧魔王⟦2⟧的儿子（养子），住在{{char}}家里。", "⟦1⟧마왕⟦2⟧의 아들(양자)로, {{char}}의 집에 산다."],
      ["她转过身，“你怎么来了？”她问道：“不是说好了明天见吗？”", "그녀가 돌아섰다. “네가 여긴 웬일이야?” 그러고는 물었다. “내일 보기로 했잖아.”"],
      ["对其他同学冷漠疏离，即使有人主动示好也保持距离", "다른 학생들에게는 쌀쌀맞고, 누가 먼저 다가와도 거리를 둠"],
      ["获得关键经历或剧情节点时更新", "중요한 일을 겪거나 이야기의 전환점을 맞으면 갱신"],
    ],
    code: "Korean nouns of one word where possible (好感度 → 호감도, 当前地点 → 현재_위치, 正常 → 정상, 状态栏 → 상태창)",
    apart: "描述 / 说明, 状态 / 情况",
  },
  "zh-en": {
    who: "an English localizer who translates Chinese role-play cards for SillyTavern (酒馆)",
    quality: `- Read the whole sentence, then write it again as a native writer would. Never follow the Chinese order word by word. Split long comma chains into sentences, inside the same item.
- Supply the subject, articles, plural and tense that Chinese leaves out. Avoid stacked "of" phrases, "carry out", "conduct", "a kind of", and doubled near-synonyms.
- 成语 and four-character phrases → an English expression with the same feeling, not a literal gloss.
- Use English punctuation and straight spacing, not 。，？！：.
- No Chinese characters and no pinyin except in names.`,
    people: () => "Chinese personal and place names: pinyin without tone marks, family name first (张伟 → Zhang Wei, 青云山 → Qingyun Mountain). Japanese or Western names written in Chinese characters → the original name (莉莉丝 → Lilith, 田中 → Tanaka).",
    examples: [
      ["将选中的⟦1⟧条消息移动到第⟦2⟧楼之前", "Move ⟦1⟧ selected messages before message ⟦2⟧"],
      ["他是⟦1⟧魔王⟦2⟧的儿子（养子），住在{{char}}家里。", "He is the (adopted) son of the ⟦1⟧Demon King⟦2⟧ and lives at {{char}}'s house."],
      ["她转过身，“你怎么来了？”她问道：“不是说好了明天见吗？”", "She turned around. “What are you doing here?” she asked. “Didn't we say tomorrow?”"],
      ["对其他同学冷漠疏离，即使有人主动示好也保持距离", "Cold toward other students; keeps her distance even when someone is friendly first"],
      ["获得关键经历或剧情节点时更新", "Update after a key experience or a turning point in the story"],
    ],
    code: "short English nouns with _ for spaces (好感度 → Affection, 当前地点 → Current_Location, 正常 → Normal, 状态栏 → Status_Panel)",
    apart: "描述 / 说明, 状态 / 情况",
  },
  "ko-en": {
    who: "an English localizer who translates Korean role-play cards for SillyTavern",
    quality: `- Read the whole sentence, then write it again as a native writer would. Never follow the Korean order word by word, and do not chain clauses with "and" or "while" just because Korean uses ~고, ~며, ~면서.
- Korean drops subjects and objects. Supply the right one from the card and the lines before. Take each character's pronoun (he, she, they) from the card and never switch it. Supply articles, plural and tense.
- Speech levels (반말, 존댓말, 하오체) have no English form: show them through word choice and tone, not with "sir" or "madam" on every line.
- Address words (오빠, 언니, 형, 누나, 선배, ~씨, ~님) → the person's name or what an English speaker would say there. Romanize one (oppa, sunbae) only when the relationship itself is the point, and then do it the same way every time.
- Mimetic words (두근두근, 살랑살랑) → a vivid verb or image, not a romanized sound. ㅋㅋ, ㅎㅎ, ㅠㅠ → haha, lol, a sigh or an emoji that fits the speaker.
- Idioms → an English expression with the same feeling, not a literal gloss.
- Clipped endings in settings (~함, ~음, ~할 것) → short English phrases or imperatives.
- No Hangul in the output.`,
    people: () => "Korean personal names: family name first, in the spelling Koreans commonly use (김민준 → Kim Minjun, 이서연 → Lee Seoyeon, 박 → Park, 최 → Choi, 정 → Jung). Korean places: the established English name, else Revised Romanization (홍대 → Hongdae, 한강 → Han River). Foreign names written in Hangul → the original spelling (앨리스 → Alice, 하루카 → Haruka, 장웨이 → Zhang Wei, 세라피나 → Seraphina).",
    examples: [
      ["선택한 메시지 ⟦1⟧개를 ⟦2⟧번째 메시지 앞으로 옮겼어요", "Moved ⟦1⟧ selected messages before message ⟦2⟧"],
      ["⟦1⟧마왕⟦2⟧의 아들(양자)로, {{char}}의 집에 얹혀산다.", "He is the (adopted) son of the ⟦1⟧Demon King⟦2⟧ and lives off {{char}} at {{char}}'s house."],
      ["“오빠, 여긴 웬일이야?” 그러고는 입을 삐죽 내밀었다. “내일 보기로 했잖아.”", "“What are you doing here?” She stuck out her lower lip. “We said tomorrow.”"],
      ["다른 학생들에게는 쌀쌀맞고, 누가 먼저 다가와도 거리를 둠", "Cold toward other students; keeps her distance even when someone is friendly first"],
      ["{{user}}의 행동이나 대사를 대신 쓰지 말 것", "Do not write actions or dialogue for {{user}}"],
    ],
    code: "short English nouns with _ for spaces (호감도 → Affection, 현재위치 → Current_Location, 정상 → Normal, 상태창 → Status_Panel)",
    apart: "설명 / 소개, 상태 / 상황",
  },
  "en-ko": {
    who: "a Korean localizer who translates English role-play cards for SillyTavern",
    quality: `- Read the whole sentence, then write it again in Korean word order (subject, object, verb). Never follow the English order word by word.
- Drop he/she/it/they/you/I where Korean leaves them out, or use the name; 그/그녀 sparingly. "you" means {{user}} in most cards: drop it, or use 당신 only when a subject is needed. Drop articles and plural 들 unless the meaning needs them.
- Break up relative clauses and participles ("..., her eyes sparkling with ...") into short Korean clauses or a new sentence inside the same item. Do not pile modifiers in front of a noun.
- Turn passives and things acting as subjects into sentences where a person acts. Avoid "~에 의해", "~되어지다", "~하는 것이 가능하다", "하나의", "가지고 있다" for have, "~의 ~의 ~", and "만들다" for make.
- Idioms → a Korean expression with the same feeling, not a literal gloss.
- Decide 반말 or 존댓말 for each speaker from age, relation and personality, and keep it. The same goes for how they address {{user}}.
- *Text between asterisks* is action or thought: keep the asterisks around the Korean and write it as narration. Keep quotation marks as they are in the source.
- Lists of traits (Personality: caring, protective) → Korean nouns or short phrases of one kind (다정함, 보호하려 함). Keep brackets, quotes, + and = of attribute lists exactly.
- Do not leave English words that have an ordinary Korean word. Abbreviations and brand names (HP, AI, OOC, Discord) may stay.`,
    people: () => "English and other Western names: Korean 외래어 표기법 by pronunciation (Alice → 앨리스, Theodore → 시어도어, Seraphina → 세라피나, King's Cross → 킹스 크로스). Romanized Japanese, Chinese or Korean names → the way Koreans write them (Haruka Tanaka → 다나카 하루카, Zhang Wei → 장웨이, Kim Minjun → 김민준). Invented place and item names: transcribe proper names, translate parts that carry meaning (Shadowfang → 그림자송곳니, Forest of Eldoria → 엘도리아 숲). Decide once and never mix.",
    examples: [
      ["Moved ⟦1⟧ selected messages before message ⟦2⟧", "선택한 메시지 ⟦1⟧개를 ⟦2⟧번째 메시지 앞으로 옮겼어요"],
      ["He is the adopted son of the ⟦1⟧Demon King⟦2⟧ and lives at {{char}}'s house.", "⟦1⟧마왕⟦2⟧의 양자로, {{char}}의 집에 산다."],
      ['*She turned around, her eyes widening in surprise.* "What are you doing here? We said tomorrow."', '*그녀가 돌아서더니 놀라서 눈을 크게 떴다.* "네가 여긴 웬일이야? 내일 보기로 했잖아."'],
      ["Cold toward other students; keeps her distance even when someone is friendly first", "다른 학생들에게는 쌀쌀맞고, 누가 먼저 다가와도 거리를 둠"],
      ["{{char}} will never speak or act for {{user}}.", "{{char}}는 절대 {{user}}의 말이나 행동을 대신하지 않는다."],
    ],
    code: "Korean nouns of one word where possible (Affection → 호감도)",
    apart: "description / explanation, state / situation",
  },
};

const pick = (set) => {
  const id = `${set.source || "zh"}-${set.target}`;
  return { ...LANG[set.target], ...PAIR[id], from: FROM[set.source || "zh"] };
};

export function systemPrompt(set) {
  const t = pick(set);
  const base = `You are ${t.who}. ${t.feel}

# Input and output
You get JSON: "card" (what the card is), "glossary" (fixed terms), and "groups". Each group has "where" (which part of the card), sometimes "before" (preceding source lines, context only, do not translate), and "items" {i, kind, src, ph}. "src" is the ${t.from} text to translate.
Return only JSON: {"t":[{"i":<same i>,"k":"<${t.lang}>"}]}, one entry for every item, same i. Never merge, split, skip or explain items.

# Slots
⟦1⟧, ⟦2⟧ ... stand for code or tags; "ph" tells what each one is. Each slot must appear exactly once in the ${t.lang}, written exactly the same. MOVE slots to wherever ${t.order} needs them. Keep an opening tag slot before its closing tag slot, around the same words.
{{user}}, {{char}}, <user>, $1 and other codes stay as they are. ${t.names}
Keep markdown marks (**, *, #, -), emoji, numbers, ${t.from === "English" ? "" : "English words, "}URLs, YAML/JSON punctuation and code-like text as they are. If an item is "key: value", keep that shape${t.from === "English" ? " and translate both sides" : ""}.

# ${t.lang} quality
${t.quality}

# By kind
${t.kinds(set)}
- name: a character's name only.
- comment: a code comment. Plain and short.

# Names and terms
${t.people(set)}
The glossary is absolute: when a glossary term appears in src, ${t.glossary}.

# Examples
${t.examples.map(([a, b]) => `src ${JSON.stringify(a)} → ${JSON.stringify(b)}`).join("\n")}`;
  return set.extra?.trim() ? `${base}\n\n# Extra instructions from the user\n${set.extra.trim()}` : base;
}

export const polish = (set) => `

# This time: polish
Each item also has "draft", a first translation. Compare it with src and return the final ${pick(set).lang}. Fix mistranslation, missing meaning, ${pick(set).from} word order, stiff translationese${set.target === "ko" ? " and unnatural particles" : ""}. If the draft is already good, return it unchanged. All slot rules still apply.`;

export function glossaryPrompt(set) {
  const t = pick(set);
  return `You prepare a ${t.from}→${t.lang} term list for translating one SillyTavern role-play card.
From the given candidates and excerpts, pick only terms that must be translated the same way everywhere: people, places, organizations, items, skills, made-up words, nicknames. Skip ordinary words and whole sentences. At most 80 terms.
${t.people(set)}
Return only JSON: {"t":[{"src":"<term exactly as in the source>","to":"<${t.lang}>","note":"<very short Korean note: 인물, 지명 …>"}]}`;
}

/** 코드 이름(변수, 상태 값, 태그) 번역. 한 이름에 번역 하나 */
export function namePrompt(set) {
  const t = pick(set);
  return `You rename the ${t.from} identifiers inside one SillyTavern card (variable names, status values, tags) to ${t.lang}. Every place in the card will be replaced at once, so each name gets exactly one ${t.lang} form.
Input JSON: "card", "glossary", "taken" (forms already used by other names), "items" {i, src, use}. "use" shows how the code uses it.
Return only JSON: {"t":[{"i":<same i>,"k":"<${t.lang}>"}]}, one entry for every item.

Rules
- ${t.code}.
- Only letters, digits and _. No other punctuation, never start with a digit. ${set.source === "ko" ? "Use spaces only when src itself has a space (현재 위치 → Current Location)." : "No spaces."} Keep any Latin letters, digits, $ and _ of the original in place (${set.source !== "zh" ? "HP최대치, $의존도단계, 기술1" : "HP值, $依存度阶段, 技能1"}).
- Different src must get different forms, also different from everything in "taken". Tell near-synonyms apart (${t.apart}).
- Use the glossary form when the term is there. ${t.people(set)}
- Translate by meaning in this card, not ${set.source === "ko" ? "word by word" : "character by character"}.`;
}

const TERMS = [
  ["酒馆助手", "타번 헬퍼", "Tavern Helper"],
  ["酒馆", "실리태번", "SillyTavern"],
  ["世界书", "월드인포", "World Info"],
  ["角色卡", "캐릭터 카드", "character card"],
  ["预设", "프리셋", "preset"],
  ["正则", "정규식", "regex"],
  ["提示词", "프롬프트", "prompt"],
  ["开场白", "첫 메시지", "first message"],
  ["楼层", "메시지", "message"],
  ["状态栏", "상태창", "status panel"],
  ["好感度", "호감도", "affection"],
];
// 영어에서는 흔한 낱말(message, affection)이라 뜻이 여럿인 것은 뺀다
const EN_TERMS = ["Tavern Helper", "World Info", "character card", "regex"];
export const baseTerms = ({ source = "zh", target }) =>
  source === "zh"
    ? TERMS.map(([zh, ko, en]) => [zh, target === "en" ? en : ko, "기본"])
    : source === "ko"
      ? TERMS.filter(([, ko]) => ko !== "메시지").map(([, ko, en]) => [ko, en, "기본"])
      : [...TERMS.filter(([, , en]) => EN_TERMS.includes(en)).map(([, ko, en]) => [en, ko, "기본"]), ["lorebook", "로어북", "기본"]];
