// Homepage: reveal on scroll, the looping cards, and the monthly / yearly price switch.

var T = (s) => (window.__t && window.__t[s]) || s;

const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
function seg(el, cb) {
  const S = [...el.querySelectorAll("span")],
    I = el.querySelector("i");
  let cur = 0;
  const place = () => {
    I.style.width = S[cur].offsetWidth + "px";
    I.style.transform = `translateX(${S[cur].offsetLeft}px)`;
  };
  const set = (n) => {
    cur = n;
    S.forEach((s, k) => s.classList.toggle("on", k === n));
    place();
    cb && cb(n);
  };
  S.forEach((s, k) => (s.onclick = () => set(k)));
  requestAnimationFrame(place);
  return { set, place };
}

/* reveal */
let io;
const arm = () => {
  io && io.disconnect();
  const R = $$(".rv");
  R.forEach((e) => e.classList.remove("in"));
  io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      }),
    { threshold: 0.15 },
  );
  setTimeout(() => R.forEach((e) => io.observe(e)), 60);
  clearTimeout(arm.t);
  arm.t = setTimeout(() => R.forEach((e) => e.classList.add("in")), 5000);
};
/* cards: slide on their own and loop forever; hover stops them; arrows, wheel and swipe still work */
const tr = $("#tr"),
  pg = $("#pg"),
  N = tr.children.length;
for (let k = 0; k < 2; k++)
  [...tr.children].slice(0, N).forEach((c) => {
    const d = c.cloneNode(true);
    d.setAttribute("aria-hidden", "true");
    tr.append(d);
  });
let W = 0,
  x = 0,
  hover = false,
  hold = 0,
  anim = null,
  prevT = 0;
const SPEED = 28;
const step = () => tr.children[1].offsetLeft - tr.children[0].offsetLeft;
function upd() {
  const w = tr.children[N].offsetLeft - tr.children[0].offsetLeft;
  if (!w) return;
  if (!W) x = w;
  else x = w + ((((x - W) % W) + W) % W) * (w / W);
  W = w;
  tr.scrollLeft = x;
}
const ease = (t) => 1 - Math.pow(1 - t, 3);
function nudge(d) {
  const now = performance.now();
  anim = { from: x, to: x + d * step(), t0: now };
  hold = now + 2500;
}
$("#nx").onclick = () => nudge(1);
$("#pv").onclick = () => nudge(-1);
tr.addEventListener("mouseenter", () => (hover = true));
tr.addEventListener("mouseleave", () => (hover = false));
tr.addEventListener(
  "scroll",
  () => {
    if (!anim && Math.abs(tr.scrollLeft - x) > 1.5) {
      x = tr.scrollLeft;
      hold = performance.now() + 2500;
    }
  },
  { passive: true },
);
["pointerdown", "touchstart", "wheel"].forEach((e) =>
  tr.addEventListener(
    e,
    () => {
      hold = performance.now() + 2500;
    },
    { passive: true },
  ),
);
(function tick(t) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (t - prevT) / 1000 || 0);
  prevT = t;
  if (!W || !tr.offsetParent) return;
  if (anim) {
    const p = Math.min(1, (t - anim.t0) / 450);
    x = anim.from + (anim.to - anim.from) * ease(p);
    if (p >= 1) anim = null;
  } else if (!hover && t > hold) x += SPEED * dt;
  else return;
  if (x >= 2 * W) {
    x -= W;
    if (anim) {
      anim.from -= W;
      anim.to -= W;
    }
  }
  if (x < W) {
    x += W;
    if (anim) {
      anim.from += W;
      anim.to += W;
    }
  }
  tr.scrollLeft = x;
  const vw = Math.min(1, tr.clientWidth / W),
    p = ((x - W) % W) / W;
  pg.style.width = vw * 100 + "%";
  pg.style.transform = `translateX(${p * (1 / vw - 1) * 100}%)`;
})(0);
setInterval(() => {
  if (W && tr.offsetParent && !anim) {
    if (tr.scrollLeft >= 2 * W) {
      x = tr.scrollLeft - W;
      tr.scrollLeft = x;
    } else if (tr.scrollLeft < W) {
      x = tr.scrollLeft + W;
      tr.scrollLeft = x;
    }
  }
}, 300);
new ResizeObserver(upd).observe(tr);

/* pricing */
const psel = seg($("#psel"), (n) => {
  $(".p1").textContent = n ? "¥9,800" : "¥980";
  $$(".plan .pr small").forEach(
    (s) => (s.textContent = " / " + (n ? T("年") : T("月"))),
  );
  $(".plan .save").hidden = !n;
});

arm();
requestAnimationFrame(upd);
