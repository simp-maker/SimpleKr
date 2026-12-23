// View: 원문 위에 씌운 "해독된 글자 + 원문 위치" 창.
//
// JS 문자열 안의 HTML 안의 onclick 처럼 겹겹이 들어 있는 글도, 글자마다 원문 위치를 들고 다니므로
// 고칠 곳만 정확히 바꾸고 나머지는 한 글자도 건드리지 않을 수 있다.
//  - text    해독된 글자. 보호할 덩어리(매크로, 태그, ${식} 등)는 FILL 한 글자로 접혀 있다.
//  - s, e    각 글자의 원문 시작/끝 위치
//  - atoms   접힌 덩어리 정보 (off + 인덱스로 찾음)
//  - enc     번역문을 원문 자리의 문법에 맞게 되돌리는 함수
export const FILL = "\ua840"; // JS 식별자로도 유효한 글자라 파서를 통과한다

export class View {
  constructor(text, s, e, enc, atoms = new Map(), off = 0) {
    Object.assign(this, { text, s, e, enc, atoms, off });
  }
  static root(text) {
    const n = text.length;
    const s = new Int32Array(n);
    const e = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      s[i] = i;
      e[i] = i + 1;
    }
    return new View(text, s, e, (x) => x);
  }
  get length() {
    return this.text.length;
  }
  atom(i) {
    return this.atoms.get(this.off + i);
  }
  slice(a, b = this.length) {
    return new View(this.text.slice(a, b), this.s.subarray(a, b), this.e.subarray(a, b), this.enc, this.atoms, this.off + a);
  }
  trim() {
    let a = 0;
    let b = this.length;
    while (a < b && /\s/.test(this.text[a])) a++;
    while (b > a && /\s/.test(this.text[b - 1])) b--;
    return this.slice(a, b);
  }
  withEnc(fn) {
    const outer = this.enc;
    return new View(this.text, this.s, this.e, (x) => outer(fn(x)), this.atoms, this.off);
  }

  /** 구간들을 한 글자로 접는다. ranges: [{a, b, as?, ...정보}] (as 기본 FILL) */
  collapse(ranges) {
    if (!ranges.length) return this;
    ranges = [...ranges].sort((x, y) => x.a - y.a || y.b - x.b);
    const text = [];
    const s = [];
    const e = [];
    const atoms = new Map();
    let i = 0;
    const copy = (to) => {
      for (; i < to; i++) {
        const at = this.atom(i);
        if (at) atoms.set(s.length, at);
        text.push(this.text[i]);
        s.push(this.s[i]);
        e.push(this.e[i]);
      }
    };
    for (const r of ranges) {
      if (r.a < i || r.b <= r.a) continue;
      copy(r.a);
      atoms.set(s.length, r);
      text.push(r.as ?? FILL);
      s.push(this.s[r.a]);
      e.push(this.e[r.b - 1]);
      i = r.b;
    }
    copy(this.length);
    return new View(text.join(""), Int32Array.from(s), Int32Array.from(e), this.enc, atoms);
  }
}

/** 해독 결과를 쌓아 자식 View를 만든다. */
export class Builder {
  text = [];
  s = [];
  e = [];
  atoms = new Map();
  /** parent의 [a,b) 구간이 해독 글자 ch(여러 코드 단위 가능)가 됨 */
  push(parent, a, b, ch) {
    for (let k = 0; k < ch.length; k++) {
      const at = b - a === 1 && ch.length === 1 && parent.atom(a);
      if (at) this.atoms.set(this.s.length, at);
      this.text.push(ch[k]);
      this.s.push(parent.s[a]);
      this.e.push(parent.e[b - 1]);
    }
  }
  /** 원문 위치를 직접 주는 덩어리 */
  pushAtom(rs, re, info) {
    this.atoms.set(this.s.length, info);
    this.text.push(FILL);
    this.s.push(rs);
    this.e.push(re);
  }
  done(enc) {
    return new View(this.text.join(""), Int32Array.from(this.s), Int32Array.from(this.e), enc, this.atoms);
  }
}
