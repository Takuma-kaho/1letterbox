// Help, contact, and legal pages: help search, the table of contents that follows reading, and the contact form choices.
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];

/* table of contents: follow the reading position, jump on click */
const tocLinks = $$("[data-t]");
let spyLock = null,
  spyTimer;
function spy() {
  if (!tocLinks.length) return;
  if (spyLock) {
    tocLinks.forEach((l) => l.classList.toggle("on", l.dataset.t === spyLock));
    return;
  }
  let cur = tocLinks[0];
  for (const l of tocLinks) {
    const t = document.getElementById(l.dataset.t);
    if (t && t.getBoundingClientRect().top <= 120) cur = l;
  }
  if (
    window.innerHeight + window.scrollY >=
    document.documentElement.scrollHeight - 4
  ) {
    const last = tocLinks[tocLinks.length - 1],
      t = document.getElementById(last.dataset.t);
    if (t && t.getBoundingClientRect().top < window.innerHeight) cur = last;
  }
  tocLinks.forEach((l) => l.classList.toggle("on", l === cur));
}
addEventListener("scroll", spy, { passive: true });
tocLinks.forEach((l) =>
  l.addEventListener("click", () => {
    const t = document.getElementById(l.dataset.t);
    if (!t) return;
    spyLock = l.dataset.t;
    clearTimeout(spyTimer);
    spyTimer = setTimeout(() => {
      spyLock = null;
    }, 900);
    spy();
    scrollTo({
      top: t.getBoundingClientRect().top + scrollY - 86,
      behavior: "smooth",
    });
  }),
);
spy();

/* contact: kind of question */
$$("#kinds .kind").forEach((e) =>
  e.addEventListener("click", () =>
    $$("#kinds .kind").forEach((x) => x.classList.toggle("on", x === e)),
  ),
);

/* help article opened from a search result or the side list */
const params = new URLSearchParams(location.search);
if ($(".doc h1") && params.get("t")) {
  $(".doc h1").textContent = params.get("t");
  const crumb = $(".doc .crumb a:last-of-type");
  if (crumb && params.get("c")) crumb.textContent = params.get("c");
  $$(".side a").forEach((a) =>
    a.classList.toggle("on", a.textContent === params.get("t")),
  );
}

/* help search */
const IDX = [
  ["はじめてのエージェントをつなぐ", "はじめる"],
  ["アカウントを作る", "はじめる"],
  ["アドレスを作る", "アドレスとメール"],
  ["アドレスを増やす", "アドレスとメール"],
  ["見せる範囲を決める", "アドレスとメール"],
  ["承認のルールを決める", "承認と権限"],
  ["承認の期限が切れたら", "承認と権限"],
  ["つないだエージェントを止める", "エージェントをつなぐ"],
  ["接続を外す", "エージェントをつなぐ"],
  ["うまくつながらないとき", "エージェントをつなぐ"],
  ["プランを変える", "料金とお支払い"],
  ["領収書を受け取る", "料金とお支払い"],
  ["解約する", "料金とお支払い"],
  ["データを書き出す", "アカウント"],
  ["アカウントを消す", "アカウント"],
];
const box = $("#search"),
  q = $("#q"),
  res = $("#res");
if (box) {
  let hits = [],
    sel = 0;
  const esc = (t) =>
    t.replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
    );
  const href = ([t, c]) =>
    `/help/article/?t=${encodeURIComponent(t)}&c=${encodeURIComponent(c)}`;
  const find = () => {
    const v = q.value.trim(),
      tok = v.split(/\s+/).filter(Boolean);
    hits = tok.length
      ? IDX.filter(([t, c]) => tok.every((k) => (t + c).includes(k)))
      : IDX.slice(0, 5);
    sel = 0;
    const hl = (t) =>
      tok
        .reduce(
          (a, k) => a.split(esc(k)).join("\u0001" + esc(k) + "\u0002"),
          esc(t),
        )
        .replace(/\u0001/g, "<mark>")
        .replace(/\u0002/g, "</mark>");
    res.innerHTML =
      (tok.length ? "" : "<h6>よく読まれている記事</h6>") +
      (hits.length
        ? hits
            .map(
              (h, i) =>
                `<a href="${href(h)}" data-i="${i}" class="${i ? "" : "on"}">${hl(h[0])}<small>${esc(h[1])}</small></a>`,
            )
            .join("")
        : `<div class="none">「${esc(v)}」に合う記事はありませんでした。<br><a href="/contact/" style="padding:0;display:inline;color:var(--acc);font-weight:600">お問い合わせ</a>から聞いてください。</div>`);
    box.classList.add("open");
  };
  box.addEventListener("click", () => q.focus());
  q.addEventListener("focus", find);
  q.addEventListener("input", find);
  q.addEventListener("keydown", (e) => {
    const as = [...res.querySelectorAll("a[data-i]")];
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && as.length) {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + as.length) % as.length;
      as.forEach((a, i) => a.classList.toggle("on", i === sel));
    }
    if (e.key === "Enter" && hits[sel]) location.href = href(hits[sel]);
    if (e.key === "Escape") {
      box.classList.remove("open");
      q.blur();
    }
  });
  res.addEventListener("mousedown", (e) => {
    if (e.target.closest("a")) e.preventDefault();
  });
  q.addEventListener("blur", () =>
    setTimeout(() => box.classList.remove("open"), 150),
  );
  $("#pop")?.addEventListener("click", (e) => {
    const t = e.target.closest("span");
    if (!t) return;
    q.value = t.textContent;
    q.focus();
    find();
  });
  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      q.focus();
    }
  });
}
