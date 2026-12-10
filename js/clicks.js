"use strict";
// © 2026–2027 Jacob Scott. All rights reserved.
// A soft tap sound on buttons. It uses Web Audio, so it follows the phone's own setting: the ringer switch on
// silent means no sound, like the keyboard's ticks. No sound files, nothing to download.
(function () {
  let ctx = null;
  function play() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!ctx) ctx = new AC();
      if (ctx.state === "suspended") ctx.resume();
      const t = ctx.currentTime;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1500, t);
      osc.frequency.exponentialRampToValueAtTime(700, t + 0.03);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.06, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.05);
    } catch (e) { /* no sound is fine */ }
  }
  document.addEventListener("click", (e) => {
    const t = e.target && e.target.closest && e.target.closest("button, a[href], select, summary, [role=radio], [role=switch], .check-row");
    if (t && !t.disabled) play();
  }, true);
})();
