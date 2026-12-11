// Guided tour: dims the screen, rings one item, draws an arrow to it, shows a tip with Next and Skip.
// TN.tour.start(steps, onEnd). A step is { el: () => element, title, text, before?: async () => {} }.
(function (root) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  let running = false;

  function make(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function start(steps, onEnd) {
    if (running || !steps || !steps.length) return;
    running = true;
    const wrap = make("div", "tour");
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Guided tour");
    const spot = make("div", "tour-spot"), ring = make("div", "tour-ring"), pulse = make("div", "tour-ring tour-pulse");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "tour-arrow");
    const card = make("div", "tour-card");
    const head = make("div", "tour-title"), body = make("div", "tour-text");
    const foot = make("div", "tour-foot");
    const skip = make("button", "tour-skip", "Skip"); skip.type = "button";
    const dots = make("div", "tour-dots");
    const next = make("button", "tour-next"); next.type = "button";
    foot.append(skip, dots, next);
    card.append(head, body, foot);
    wrap.append(spot, ring, pulse, svg, card);
    document.body.append(wrap);

    let i = 0, busy = false;
    let glowing = null;
    const unglow = () => { if (glowing) glowing.classList.remove("tour-glow"); glowing = null; };
    const finish = async () => {
      unglow();
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      wrap.remove();
      running = false;
      if (onEnd) await onEnd();
    };
    const onKey = (e) => { if (e.key === "Escape") finish(); };
    document.addEventListener("keydown", onKey);

    function place() {
      const s = steps[i], target = s.el && s.el();
      if (!target) return;
      const r = target.getBoundingClientRect(), m = 6, vw = window.innerWidth, vh = window.innerHeight;
      const L = Math.max(4, r.left - m), T = Math.max(4, r.top - m), W = Math.min(vw - 8, r.width + 2 * m), H = r.height + 2 * m;
      for (const e of [spot, ring, pulse]) Object.assign(e.style, { left: `${L}px`, top: `${T}px`, width: `${W}px`, height: `${H}px` });
      const above = T + H / 2 > vh * 0.5;                          // target low on screen: tip goes above it
      const ch = card.offsetHeight, gap = 38;
      const top = above ? Math.max(12, T - gap - ch) : Math.min(vh - ch - 12, T + H + gap);
      card.style.top = `${top}px`; card.style.bottom = "auto";
      const cr = card.getBoundingClientRect();
      const cx = Math.min(Math.max(L + W / 2, 24), vw - 24);
      const sx = Math.min(Math.max(cx, cr.left + 28), cr.right - 28), sy = above ? cr.bottom : cr.top;
      const ty = above ? T : T + H, dir = above ? 1 : -1;          // the arrow runs from the card to the ring
      const bend = Math.max(8, Math.abs(ty - sy) * 0.4);
      svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      svg.textContent = "";
      const arrow = document.createElementNS(NS, "path");   // one path: the line and its head, so they always meet
      arrow.setAttribute("d", `M${sx} ${sy} C${sx} ${sy + dir * bend} ${cx} ${ty - dir * bend} ${cx} ${ty} M${cx - 9} ${ty - dir * 13} L${cx} ${ty} L${cx + 9} ${ty - dir * 13}`);
      svg.append(arrow);
    }

    async function show() {
      busy = true;
      const s = steps[i];
      if (s.before) await s.before();
      const t = s.el && s.el();
      if (!t) { busy = false; if (i < steps.length - 1) { i++; return show(); } return finish(); }
      t.scrollIntoView({ block: "center" });
      await wait(380);                                             // let the menu or the scroll settle
      unglow();
      const g = s.also && s.also();
      if (g) { g.classList.add("tour-glow"); glowing = g; }
      head.textContent = s.title; body.textContent = s.text;
      dots.textContent = "";
      if (steps.length > 8) { dots.append(make("span", "tour-count", `${i + 1} of ${steps.length}`)); }   // too many for dots
      else steps.forEach((_, k) => { const d = make("button", k === i ? "tour-dot on" : "tour-dot"); d.type = "button"; d.setAttribute("aria-label", `Step ${k + 1} of ${steps.length}`); d.addEventListener("click", () => { if (!busy && k !== i) { i = k; show(); } }); dots.append(d); });
      next.textContent = i === steps.length - 1 ? "Done" : "Next";
      card.classList.remove("in"); void card.offsetWidth; card.classList.add("in");
      place();
      busy = false;
    }
    window.addEventListener("resize", place);
    let sx0 = null;   // swipe the card right to go back one step
    card.addEventListener("touchstart", (e) => { sx0 = e.touches[0].clientX; }, { passive: true });
    card.addEventListener("touchend", (e) => { if (sx0 === null) return; const dx = e.changedTouches[0].clientX - sx0; sx0 = null; if (dx > 60 && i > 0 && !busy) { i--; show(); } }, { passive: true });
    next.addEventListener("click", () => { if (busy) return; if (i < steps.length - 1) { i++; show(); } else finish(); });
    skip.addEventListener("click", finish);
    await show();
  }

  /** The welcome screen before the tour. onStart runs when Start is tapped, onSkip when Skip is tapped. */
  function welcome(onStart, onSkip) {
    if (running) return;
    running = true;   // the tour can't open on top of it
    const wrap = make("div", "tour-welcome");
    wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-label", "Welcome to Trail Notes");
    const logo = make("img", "tw-logo"); logo.src = "icons/icon-192.png"; logo.alt = "";
    const list = make("div", "tw-list");
    for (const t of ["The menu features", "How to complete a trail", "How to sync your data"]) list.append(make("div", "tw-item", t));
    const go = make("button", "tw-start", "Start"); go.type = "button";
    const skip = make("button", "tw-skip", "Skip for now"); skip.type = "button";
    wrap.append(logo, make("h2", "tw-title", "Welcome to Trail Notes"), make("p", "tw-sub", "Learn Trail Notes in 3 sections"), make("p", "tw-learn", "Here's what we'll learn"), list, go, skip);
    document.body.append(wrap);
    const close = () => { wrap.remove(); running = false; };
    go.addEventListener("click", () => { close(); onStart && onStart(); });
    skip.addEventListener("click", () => { close(); onSkip && onSkip(); });
  }

  (root.TN = root.TN || {}).tour = { start, welcome, running: () => running };
})(typeof window !== "undefined" ? window : globalThis);
