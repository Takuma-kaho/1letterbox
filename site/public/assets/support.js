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

/* contact form: real checks before sending, then the sent page */
const KIND_LABELS = {
  usage: "使い方",
  billing: "料金・請求",
  bug: "不具合",
  other: "その他",
};
const form = $("#contact");
if (form) {
  const kinds = $$("#kinds .kind");
  kinds.forEach((k) =>
    k
      .querySelector("input")
      .addEventListener("change", () =>
        kinds.forEach((x) =>
          x.classList.toggle("on", x.querySelector("input").checked),
        ),
      ),
  );

  const MAX_IMAGE = 10 * 1024 * 1024;
  const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  const image = $("#image"),
    drop = $("#drop"),
    file = $("#file"),
    imageErr = $("#imageErr");
  let chosen = null,
    previewUrl = null;
  const clearFile = () => {
    chosen = null;
    image.value = "";
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    file.hidden = true;
    drop.hidden = false;
  };
  const pick = (f) => {
    imageErr.classList.remove("show");
    if (!f) return;
    if (!TYPES.includes(f.type)) {
      imageErr.textContent = "PNG / JPG / WebP / GIF の画像を選んでください";
      imageErr.classList.add("show");
      return;
    }
    if (f.size > MAX_IMAGE) {
      imageErr.textContent = "10MBまでの画像にしてください";
      imageErr.classList.add("show");
      return;
    }
    chosen = f;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(f);
    $("#filePreview").src = previewUrl;
    $("#fileName").textContent = f.name;
    file.hidden = false;
    drop.hidden = true;
  };
  image.addEventListener("change", () => pick(image.files[0]));
  ["dragenter", "dragover"].forEach((t) =>
    drop.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.add("over");
    }),
  );
  ["dragleave", "drop"].forEach((t) =>
    drop.addEventListener(t, () => drop.classList.remove("over")),
  );
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    pick(e.dataTransfer.files[0]);
  });
  $("#fileRemove").addEventListener("click", clearFile);

  const field = (n) => form.elements.namedItem(n);
  const errOf = (n) => form.querySelector(`.err[data-for="${n}"]`);
  const setBad = (n, bad) => {
    errOf(n).classList.toggle("show", bad);
    field(n).classList.toggle("bad", bad);
  };
  ["name", "email", "body"].forEach((n) =>
    field(n).addEventListener("input", () => setBad(n, false)),
  );
  field("agree").addEventListener("change", () => setBad("agree", false));
  const validate = () => {
    const checks = {
      name: field("name").value.trim() !== "",
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(field("email").value.trim()),
      body: field("body").value.trim() !== "",
      agree: field("agree").checked,
    };
    let first = null;
    for (const [n, ok] of Object.entries(checks)) {
      setBad(n, !ok);
      if (!ok && first === null) first = n;
    }
    if (first !== null) field(first).focus();
    return first === null;
  };

  const send = $("#send"),
    formErr = $("#formErr");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    formErr.hidden = true;
    if (!validate()) return;
    // The file input is empty when the image was dropped, so send the one chosen.
    const data = new FormData(form);
    data.set("image", chosen ?? new Blob([]), chosen?.name ?? "");
    send.disabled = true;
    send.textContent = "送信しています…";
    let result = null;
    try {
      const res = await fetch("/api/contact", { method: "POST", body: data });
      result = await res.json();
    } catch {
      result = null;
    }
    if (result?.ok) {
      location.href = `/contact/sent/?id=${encodeURIComponent(result.id)}&kind=${encodeURIComponent(data.get("kind"))}`;
      return;
    }
    send.disabled = false;
    send.textContent = "送信する";
    formErr.textContent =
      result?.error === "limit"
        ? "短いあいだに何度も送られました。少し待ってから送ってください。"
        : result?.error === "invalid"
          ? "入力を確かめてください。"
          : "送れませんでした。時間をおいてもう一度試すか、support@1letterbox.com に直接送ってください。";
    formErr.hidden = false;
  });
}

/* sent page: the receipt number, the kind, and when to expect a reply */
const rcptId = $("#rcptId");
if (rcptId) {
  const p = new URLSearchParams(location.search);
  const id = p.get("id");
  if (id) rcptId.textContent = `#${id}`;
  const kind = p.get("kind");
  $("#rcptKind").textContent = KIND_LABELS[kind] ?? "—";
  // Two business days for most questions, one for a bug.
  const days = kind === "bug" ? 1 : 2;
  const by = new Date();
  for (let left = days; left > 0;) {
    by.setDate(by.getDate() + 1);
    if (by.getDay() !== 0 && by.getDay() !== 6) left--;
  }
  $("#rcptBy").textContent =
    `${by.getMonth() + 1}月${by.getDate()}日（${"日月火水木金土"[by.getDay()]}）まで`;
}

/* "was this helpful" on help articles (nothing is sent anywhere) */
$("#helpful")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-helpful]");
  if (!b) return;
  e.currentTarget.innerHTML =
    b.dataset.helpful === "yes"
      ? "<span>ありがとうございます。</span>"
      : '<span>ありがとうございます。わからないところは、<a class="link" href="/contact/">お問い合わせ</a>から聞いてください。</span>';
});

/* help search: [title, category, slug, extra keywords] */
const IDX = [
  [
    "はじめてのエージェントをつなぐ",
    "はじめる",
    "connect-agent",
    "MCP OAuth APIキー 接続 登録 Claude Cursor ChatGPT URL",
  ],
  [
    "承認の通知を受け取る",
    "はじめる",
    "notifications",
    "通知 プッシュ ブラウザ Discord Telegram iPhone iPad ホーム画面",
  ],
  [
    "自分のCloudflareで動かす",
    "はじめる",
    "self-host",
    "セルフホスト 導入 インストール Cloudflare GitHub ドメイン デプロイ 更新 オープンソース",
  ],
  [
    "専用アドレスのしくみ",
    "アドレスとメール",
    "addresses",
    "アドレス 作る 増やす 止める 一時停止 再開 削除 消す 共有 引き継ぎ 移管 台帳 サービス",
  ],
  [
    "普段使いのメールをつなぐ",
    "アドレスとメール",
    "personal-mail",
    "Gmail 普段使い 転送 連携 メール連携 送信 Google",
  ],
  [
    "見せる範囲を決める",
    "アドレスとメール",
    "view-rules",
    "見せる 閲覧 範囲 読める 絞る 広げる 認証メール 決まり",
  ],
  [
    "承認のしくみ",
    "承認と安全",
    "approvals",
    "承認 拒否 期限 期限切れ 認証コード 送信 自動承認 リクエスト",
  ],
  [
    "送れる範囲を決める",
    "承認と安全",
    "sending",
    "送信 送る 宛先 自動承認 1日 上限 送れる数 添付ファイル ドメイン",
  ],
  [
    "怪しいメールと隔離",
    "承認と安全",
    "suspicious-mail",
    "怪しい なりすまし 隔離 フィッシング 命令 プロンプトインジェクション SPF DKIM DMARC リンク",
  ],
  [
    "エージェントを止める・外す",
    "管理",
    "pause-revoke",
    "停止 一時停止 止める 再開 接続解除 外す 取り消し 90日 履歴",
  ],
  [
    "データを書き出す・消す",
    "管理",
    "data",
    "書き出し エクスポート バックアップ zip 削除 消す 退会 保持期間 残す期間",
  ],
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
  const href = ([, , slug]) => `/help/${slug}/`;
  const find = () => {
    const v = q.value.trim(),
      tok = v.split(/\s+/).filter(Boolean);
    hits = tok.length
      ? IDX.filter(([t, c, , keys]) => {
          const hay = `${t} ${c} ${keys}`.toLowerCase();
          return tok.every((k) => hay.includes(k.toLowerCase()));
        })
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
