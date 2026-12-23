// 영어 원문 판별. 코드도 영어라서 "영어 글자가 있다"만으로는 글인지 알 수 없다.
// 확실한 글만 번역하고, 애매한 것은 잠가 두고 사용자에게 맡기고, 코드로 보이면 건드리지 않는다.
import { FILL } from "./view.js";

const FILLS = new RegExp(FILL, "g");
const COMMON = new Set("a an the is are was were be been am to of in on at for from with without and or but not no you your i my me we our it its this that these those they their he she his her please have has had do does did can cannot could will would should must may if when then than as by so all any each more are there here what who how why yes".split(" "));
// 문자열 하나로 떨어져 있어도 버튼 글이 분명한 말. 코드가 비교에 쓰면 그 전에 잠긴다
const BUTTON = /^\W*(?:Save|Cancel|Close|Delete|Edit|Add|Remove|Reply|Send|Post|Share|Like|Comment|Search|Back|Next|Previous|Confirm|Submit|Reset|Refresh|Loading|Settings|Collapse|Expand|Copy|Copied|Retry|Continue|Skip|Done|Saved|Unnamed|Untitled|Unknown|Empty)\W*$/;
const FILE = /^\S+\.(?:m?js|ts|css|json|png|jpe?g|webp|gif|svg|mp3|ogg|wav|mp4|html?|txt|ya?ml|woff2?)$/i;
const URL = /\b(?:https?:|data:|blob:)\S+|\bwww\.\S+|\S+@\S+\.\w+/gi;
const CSS_PROP = /(?:^|[;{\s])(?:display|position|color|background|margin|padding|border|font|width|height|top|left|right|bottom|opacity|transform|transition|animation|overflow|cursor|flex|grid|gap|z-index|text-align|white-space|box-shadow|filter|content|line-height|letter-spacing|pointer-events|(?:min|max)-(?:width|height)|--[\w-]+)(?:-[a-z]+)*\s*:/;

/** 스타일시트인가 */
export const isCss = (t) => /[^{}]*\{[^{}]*[\w-]+\s*:[^{}]*\}/.test(t) && (CSS_PROP.test(t) || /@(?:media|keyframes|import|font-face)\b/.test(t)) && !/<[a-z][\s\S]*>/i.test(t);

/** 글로 볼 수 있는 한 줄인가. code: 스크립트나 HTML 안의 글이라서 코드 조각일 수 있다 */
export function isProse(s, code) {
  const t = s.replace(FILLS, " ").replace(URL, " ").trim();
  if (!/(?<![\dA-Za-z#])[A-Za-z]{2,}/.test(t) || /^(?:true|false|null|undefined|none|nan|n\/a)$/i.test(t) || FILE.test(t) || /^\/[a-z][\w-]*(?:\s|$)/.test(t)) return false; // 마지막은 슬래시 명령
  // 다른 언어로 쓴 글에 영어가 조금 섞인 줄, JSON의 이름만 있는 줄
  if ((t.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/g) || []).length > (t.match(/[A-Za-z]/g) || []).length / 4 || /^"[\w-]+"\s*:\s*[[{]?$/.test(t)) return false;
  // 낱말 하나뿐인 식별자: stat_data, item2
  if (/^[\w$-]+$/.test(t) && /[_$\d]/.test(t)) return false;
  if (!code) return true;
  if (/^(?:[a-z]+(?:[A-Z][a-z]*)+|(?:[A-Z][a-z]+){2,}|px|r?em|v[hw]|ms|deg|fr|pt|rgba?)$/.test(t)) return false; // camelCase, 단위
  if (/<\/?[a-z][\w-]*(?:\s|$)/i.test(t) || /[\w-]+=["']|^[\w-]+=\S|^["']?\s*\/?>|\/>$/.test(t)) return false; // 잘린 태그
  if (/^[^{}]*[{;]\s*$|^\s*[}\])]+[;,]?\s*$|=>|^\s*(?:const|let|var|return|function|import|export|if\s*\(|for\s*\(|else\b)|^[\w$.]+\(.*\);?$/.test(t)) return false;
  return !(CSS_PROP.test(t) && /;\s*$|\d(?:px|em|rem|%|s|vh|vw)\b|#[\da-f]{3,8}\b/i.test(t));
}

/**
 * JS 문자열이 사람이 읽는 글인가. "yes" 번역 / "maybe" 잠가 두고 묻기 / "no" 코드 / "css"
 * shown: 화면에 나가는 자리(toastr, textContent, title …)에 있는가
 */
export function judge(s, shown) {
  if (isCss(s)) return "css";
  if (/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/i.test(s)) return "yes"; // HTML 조각. 줄마다 다시 거른다
  if (/\n/.test(s.trim())) return s.split("\n").some((l) => isProse(l, true)) ? "yes" : "no";
  if (!isProse(s, true)) return "no";
  const t = s.replace(URL, " ").trim();
  const toks = t.split(/\s+/).filter((x) => /[A-Za-z]/.test(x));
  const words = toks.filter((x) => /^["'“‘(*[]*[A-Za-z]+(?:['’/-][A-Za-z]+)*[.,!?:;…)\]"'”’*]*$/.test(x));
  if (!words.length || words.length < toks.length * 0.6 || /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|noopener noreferrer)$/.test(t)) return "no";
  const bare = words.map((x) => x.replace(/[^A-Za-z'’-]/g, "").toLowerCase());
  const plain = bare.some((x) => COMMON.has(x));
  if (!plain && /\b(?:serif|sans|monospace|cursive|arial|helvetica|roman|segoe|courier|verdana|georgia|yyyy|dd|hh)\b/i.test(t)) return "no";
  if (!plain && words.some((x) => /^[a-z]+-[a-z-]+$/.test(x))) return "no"; // btn-primary
  const starts = /^[^A-Za-z]*[A-Z]/.test(t);
  const ends = /[A-Za-z)][.!?…:]["'”’]?$/.test(t);
  if ((words.length > 1 && (plain || starts || ends)) || (starts && ends)) return "yes";
  if (BUTTON.test(t)) return "yes";
  if (shown) return words.length > 1 || starts || ends || s.includes(FILL) ? "yes" : "maybe";
  return words.length > 1 || (starts && !s.includes(FILL)) || ends ? "maybe" : "no";
}
