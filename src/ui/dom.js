/** h("div.card", {onclick}, 자식들) 글자는 항상 글자로만 넣는다 (카드 속 HTML이 실행되지 않게) */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name || "div");
  if (cls.length) el.className = cls.join(" ");
  if (props && (typeof props !== "object" || props.nodeType || Array.isArray(props))) kids.unshift(props), (props = null);
  for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k.startsWith("on") || k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}

let box;
export function toast(text, kind = "info") {
  box ??= document.body.appendChild(h("div.toasts", { role: "status", ariaLive: "polite" }));
  const el = h("div.toast." + kind, text);
  box.append(el);
  setTimeout(() => el.remove(), kind === "error" ? 9000 : 4500);
}

export function save(name, data, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function pick(accept) {
  return new Promise((ok) => {
    const i = h("input", { type: "file", accept });
    i.onchange = () => ok(i.files[0]);
    i.click();
  });
}

export function dialog(title, body, actions = []) {
  const d = h("dialog.dialog", h("h2", title), body, h("div.row.end", ...actions, h("button.btn", { onclick: () => d.close() }, "닫기")));
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
  return d;
}
