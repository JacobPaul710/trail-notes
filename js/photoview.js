"use strict";
// A photo shown full screen: pinch to zoom, drag to move around, double-tap to zoom in and out. Close button top right.
(function (root) {
  let wrap = null, img = null;
  let scale = 1, x = 0, y = 0;
  const pts = new Map();
  let start = null;

  function apply() { img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; }
  function clamp() {
    if (scale <= 1) { scale = 1; x = 0; y = 0; return; }
    const w = img.clientWidth * scale, h = img.clientHeight * scale;
    const maxX = Math.max(0, (w - wrap.clientWidth) / 2 + 40), maxY = Math.max(0, (h - wrap.clientHeight) / 2 + 40);
    x = Math.max(-maxX, Math.min(maxX, x)); y = Math.max(-maxY, Math.min(maxY, y));
  }
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  function build() {
    wrap = document.createElement("div");
    wrap.className = "photo-wrap"; wrap.hidden = true;
    wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Photo. Pinch to zoom.");
    img = document.createElement("img"); img.className = "photo-img"; img.draggable = false;
    const close = document.createElement("button");
    close.type = "button"; close.className = "photo-close"; close.textContent = "Close";
    close.addEventListener("click", hide);
    wrap.append(img, close);
    document.body.append(wrap);
    let lastTap = 0;
    wrap.addEventListener("pointerdown", (e) => {
      if (e.target === close) return;
      wrap.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) start = { d: dist(), s: scale };
      if (pts.size === 1) {
        const now = Date.now();
        if (now - lastTap < 300) { scale = scale > 1 ? 1 : 2.5; clamp(); apply(); }
        lastTap = now;
      }
    });
    wrap.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size === 2 && start) {
        p.x = e.clientX; p.y = e.clientY;
        scale = Math.max(1, Math.min(6, start.s * (dist() / start.d)));
      } else if (pts.size === 1 && scale > 1) {
        x += e.clientX - p.x; y += e.clientY - p.y;
      }
      p.x = e.clientX; p.y = e.clientY;
      clamp(); apply();
    });
    const up = (e) => { pts.delete(e.pointerId); start = null; if (pts.size === 1) start = null; };
    wrap.addEventListener("pointerup", up);
    wrap.addEventListener("pointercancel", up);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && wrap && !wrap.hidden) hide(); });
  }
  function hide() { if (wrap) wrap.hidden = true; pts.clear(); }
  function open(src, alt) {
    if (!wrap) build();
    img.src = src; img.alt = alt || "Photo";
    scale = 1; x = 0; y = 0; apply();
    wrap.hidden = false;
  }
  (root.TN = root.TN || {}).photoView = { open, hide };
})(typeof self !== "undefined" ? self : this);
