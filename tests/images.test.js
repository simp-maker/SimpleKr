import assert from "node:assert/strict";
import { test } from "node:test";
import { openText } from "../src/card/document.js";
import { imageAddress, listImages, swapImages } from "../src/card/images.js";

test("그림 주소를 찾아 그 자리만 바꾼다", () => {
  const text = `<img alt="地图" src="https://a.com/m.jpg"> <img src='https://a.com/x?id=3'> <style>@import url(https://a.com/f/result.css);.a{background:url(https://a.com/m.jpg)}</style>![图](https://b.com/raw/1) <a href="https://a.com/page">글</a> https://a.com/m.jpg2 <script>f("https://a.com/b.png?v=1", 'https://a.com/lib.js')</script><p onclick="g(&quot;https://a.com/c.webp&quot;)">`;
  const doc = openText("a.html", text);
  assert.deepEqual(listImages(doc).map((x) => [x.url, x.count]), [["https://a.com/m.jpg", 2], ["https://a.com/x?id=3", 1], ["https://b.com/raw/1", 1], ["https://a.com/b.png?v=1", 1], ["https://a.com/c.webp", 1]]);
  assert.equal(swapImages(text, new Map([["https://a.com/m.jpg", "/user/images/지도.jpg"]])), text.replace('src="https://a.com/m.jpg"', 'src="/user/images/지도.jpg"').replace("url(https://a.com/m.jpg)", "url(/user/images/지도.jpg)"));
  assert.equal(swapImages(text, new Map()), text);
});

test("새 주소를 다듬는다", () => {
  assert.equal(imageAddress('"D:\\SillyTavern\\data\\default-user\\user\\images\\호그와트\\map 1.jpg"').url, "/user/images/호그와트/map%201.jpg");
  assert.equal(imageAddress("/user/images/a.png").url, "/user/images/a.png");
  assert.equal(imageAddress("https://i.example.com/a$1(2).png").url, "https://i.example.com/a%241%282%29.png");
  assert.equal(imageAddress(" ").url, "");
  assert.match(imageAddress("C:\\Users\\me\\Downloads\\a.png").error, /user\\images/);
  assert.match(imageAddress("a.png").error, /https/);
});
