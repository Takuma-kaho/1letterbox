// Static-site counterpart of web/src/components/Select.tsx. Arrow keys only
// highlight an option because committing a language navigates to another page.
const trigger = document.getElementById("language");
const chevron = trigger.querySelector(".langsw_chevron");
const menu = document.getElementById("languages");
const options = [...menu.querySelectorAll("button:enabled")];
const selected = menu.querySelector('[aria-selected="true"]');
let active = selected;

function positionMenu() {
  const rect = trigger.getBoundingClientRect();
  const gap = 4;
  const edge = 12;
  const above = rect.top - gap - edge;
  const below = innerHeight - rect.bottom - gap - edge;
  const upward = below < 240 && above > below;
  menu.style.maxHeight =
    Math.max(0, Math.min(240, upward ? above : below)) + "px";
  menu.style.left =
    Math.max(edge, Math.min(rect.left, innerWidth - menu.offsetWidth - edge)) +
    "px";
  menu.style.top =
    (upward ? rect.top - gap - menu.offsetHeight : rect.bottom + gap) + "px";
}

function highlight(option, keyboard) {
  active.removeAttribute("data-active");
  active = option;
  active.toggleAttribute("data-active", keyboard);
  trigger.setAttribute("aria-activedescendant", active.id);
  if (active.offsetTop < menu.scrollTop) menu.scrollTop = active.offsetTop;
  const bottom = active.offsetTop + active.offsetHeight;
  if (bottom > menu.scrollTop + menu.clientHeight)
    menu.scrollTop = bottom - menu.clientHeight;
}

function setOpen(open) {
  menu.hidden = !open;
  trigger.setAttribute("aria-expanded", String(open));
  trigger.classList.toggle("langsw_triggerOpen", open);
  chevron.classList.toggle("langsw_chevronOpen", open);
  if (open) {
    trigger.focus({ preventScroll: true });
    positionMenu();
    highlight(selected, false);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
  } else {
    trigger.removeAttribute("aria-activedescendant");
    window.removeEventListener("resize", positionMenu);
    window.removeEventListener("scroll", positionMenu, true);
  }
}

function choose(option) {
  setOpen(false);
  document.cookie = `lang=${option.lang};path=/;max-age=31536000;samesite=lax`;
  if (option !== selected)
    location.assign(option.value + location.search + location.hash);
}

trigger.addEventListener("click", () => setOpen(menu.hidden));
trigger.addEventListener("keydown", (event) => {
  const key = event.key;
  if (key === "ArrowUp" || key === "ArrowDown") {
    event.preventDefault();
    if (menu.hidden) return setOpen(true);
    const step = key === "ArrowDown" ? 1 : -1;
    const index =
      (options.indexOf(active) + step + options.length) % options.length;
    highlight(options[index], true);
  } else if (!menu.hidden) {
    if (key === "Tab" || key === "Escape") return setOpen(false);
    if (key === "Home" || key === "End") {
      event.preventDefault();
      highlight(key === "Home" ? options[0] : options.at(-1), true);
    } else if (key === "Enter" || key === " ") {
      event.preventDefault();
      choose(active);
    }
  }
});

// Keep keyboard focus on the combobox while the list is open.
menu.addEventListener("mousedown", (event) => event.preventDefault());
menu.addEventListener("click", (event) => {
  const option = event.target.closest("button:enabled");
  if (option) choose(option);
});
function closeOutside(event) {
  if (
    !menu.hidden &&
    !trigger.contains(event.target) &&
    !menu.contains(event.target)
  )
    setOpen(false);
}
document.addEventListener("pointerdown", closeOutside);
document.addEventListener("focusin", closeOutside);
