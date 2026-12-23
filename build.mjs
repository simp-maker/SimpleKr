// src/ 를 app.js 하나로 묶습니다. index.html을 더블클릭해도 열리게 하려고 모듈이 아닌 일반 스크립트로 만듭니다.
import { build } from "esbuild";
await build({
  entryPoints: ["src/main.js"],
  outfile: "app.js",
  bundle: true,
  format: "iife",
  target: "es2022",
  charset: "utf8",
  minify: true,
  legalComments: "inline",
  banner: { js: "/* SimpleKr 3 - src/ 에서 만든 파일입니다. 직접 고치지 말고 src/ 를 고친 뒤 npm run build */" },
});
console.log("app.js 완성");
