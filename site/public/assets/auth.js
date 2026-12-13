// Sign-in screens. The GitHub login goes to the running app, and the Standard
// plan opens Stripe Checkout (test mode); the other steps walk through sample
// screens until hosted accounts exist.

/* Translated strings (window.__t) and links in the page's language
   (window.__lp, window.__has) are set per language by the site build. */
var T = (s) => (window.__t && window.__t[s]) || s;
var L = (p) =>
  window.__has && window.__has.includes(p.split(/[?#]/)[0])
    ? window.__lp + p
    : p;
const params = new URLSearchParams(location.search);
const flow = params.get("flow") === "signup" ? "signup" : "login";
const $$ = (s) => [...document.querySelectorAll(s)];

$$("[data-act]").forEach((a) =>
  a.addEventListener("click", (e) => {
    e.preventDefault();
    const act = a.dataset.act;
    if (act === "verify")
      location.href = flow === "signup" ? L("/signup/plan/") : "/go/login";
    if (act === "backmail")
      location.href = flow === "signup" ? L("/signup/") : L("/login/");
    if (act === "pay") startPlan(a);
  }),
);

/* plan choice */
const pay = document.getElementById("paybtn");
$$(".plan").forEach((p) =>
  p.addEventListener("click", () => {
    $$(".plan").forEach((x) => x.classList.toggle("on", x === p));
    if (pay)
      pay.textContent = T("{plan}で始める").replace(
        "{plan}",
        p.querySelector("h3").textContent,
      );
  }),
);
$$(".pseg span").forEach((p, k, all) =>
  p.addEventListener("click", () => {
    all.forEach((x) => x.classList.toggle("on", x === p));
    const pr = $$(".pr");
    pr[1].firstChild.textContent = k ? "¥9,800" : "¥980";
    pr[1].lastChild.textContent = " / " + (k ? T("年") : T("月"));
  }),
);

/* the plan screen: Free goes to the app, Standard to Stripe Checkout */
async function startPlan(button) {
  const free = document.querySelector(".plan.on")?.classList.contains("free");
  if (free) {
    location.href = "/go/login";
    return;
  }
  const err = document.getElementById("payErr");
  const yearly = document
    .querySelectorAll(".pseg span")[1]
    ?.classList.contains("on");
  const label = button.textContent;
  button.textContent = T("お支払いの画面を開いています…");
  button.style.pointerEvents = "none";
  err.hidden = true;
  try {
    const body = new FormData();
    body.set("interval", yearly ? "year" : "month");
    const result = await (
      await fetch("/api/checkout", { method: "POST", body })
    ).json();
    if (result.ok) {
      location.href = result.url;
      return;
    }
    err.textContent =
      result.error === "limit"
        ? T("少し時間をおいてから、もう一度試してください。")
        : T("お支払いの画面を開けませんでした。もう一度試してください。");
  } catch {
    err.textContent = T("つながりませんでした。もう一度試してください。");
  }
  err.hidden = false;
  button.textContent = label;
  button.style.pointerEvents = "";
}

/* the done page: show what Stripe says was paid */
const sessionId = params.get("session_id");
if (sessionId && document.getElementById("doneSum")) {
  const yearly = params.get("interval") === "year";
  fetch(`/api/checkout/session?id=${encodeURIComponent(sessionId)}`)
    .then((r) => r.json())
    .then((s) => {
      if (!s.ok) return;
      document.getElementById("doneSum").textContent =
        `¥${s.amount.toLocaleString("ja-JP")} / ${yearly ? T("年") : T("月")}`;
      if (s.email) {
        document.getElementById("doneEmail").textContent = s.email;
        document.getElementById("doneFoot").textContent = s.email;
      }
    })
    .catch(() => {});
}
