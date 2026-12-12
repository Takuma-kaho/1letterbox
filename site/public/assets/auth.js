// Sign-in screens. Only the GitHub login is real (it goes to the running app);
// the other steps walk through sample screens until hosted accounts exist.
const params = new URLSearchParams(location.search);
const flow = params.get("flow") === "signup" ? "signup" : "login";
const $$ = (s) => [...document.querySelectorAll(s)];

$$("[data-act]").forEach((a) =>
  a.addEventListener("click", (e) => {
    e.preventDefault();
    const act = a.dataset.act;
    if (act === "verify")
      location.href = flow === "signup" ? "/signup/plan/" : "/go/login";
    if (act === "backmail")
      location.href = flow === "signup" ? "/signup/" : "/login/";
    if (act === "pay") {
      const on = document.querySelector(".plan.on");
      const name = on.querySelector("h3").textContent,
        price = on.querySelector(".pr").firstChild.textContent;
      location.href =
        name === "フリー"
          ? "/go/login"
          : `/signup/done/?plan=${encodeURIComponent(name)}&price=${encodeURIComponent(price)}`;
    }
  }),
);

/* plan choice */
const pay = document.getElementById("paybtn");
$$(".plan").forEach((p) =>
  p.addEventListener("click", () => {
    $$(".plan").forEach((x) => x.classList.toggle("on", x === p));
    if (pay) pay.textContent = p.querySelector("h3").textContent + "で始める";
  }),
);
$$(".pseg span").forEach((p, k, all) =>
  p.addEventListener("click", () => {
    all.forEach((x) => x.classList.toggle("on", x === p));
    const pr = $$(".pr");
    pr[1].firstChild.textContent = k ? "¥816" : "¥980";
    pr[2].firstChild.textContent = k ? "¥2,483" : "¥2,980";
  }),
);

/* after payment */
if (params.get("plan")) {
  const h1 = document.querySelector("h1"),
    sum = document.querySelector(".sum b");
  if (h1) h1.textContent = params.get("plan") + "になりました";
  if (sum) sum.textContent = "2027年1月11日　" + (params.get("price") || "");
}
