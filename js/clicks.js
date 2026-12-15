"use strict";
// © 2026–2027 Scout Smarter LLC. All rights reserved.
// A soft tap sound on buttons. It uses Web Audio, so it follows the phone's own setting: the ringer switch on
// silent means no sound, like the keyboard's ticks. No sound files, nothing to download.
(function () {
  let ctx = null;
  function ac() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  // note(frequency, start s, length s, wave, loudness, optional end frequency)
  const isMuted = () => { try { return localStorage.getItem("tn-muted") !== "0"; } catch (e) { return true; } };   // off until someone slides it on
  function note(f, at, len, type, gain, f2) {
    if (isMuted()) return;
    const c = ac(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.006, len / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + len + 0.02);
  }
  // Tell iOS these sounds are "ambient": they follow the ringer switch and never override it. Using the microphone or playing a
  // recording switches the whole app to a mode that ignores the switch, so this is set again after those.
  const ambient = () => { try { if (navigator.audioSession) navigator.audioSession.type = "ambient"; } catch (e) { /* older browsers: nothing to do */ } };
  ambient();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) ambient(); });
  const safe = (fn) => () => { try { fn(); } catch (e) { /* no sound is fine */ } };
  // Chosen sounds. Others to switch to later: click 7 "Dry click", click 20 "Retro blip" (see HANDOFF.md).
  const sounds = {
    click: safe(() => { note(2000, 0, 0.05, "sine", 0.03); note(3000, 0.03, 0.05, "sine", 0.03); note(2500, 0.06, 0.05, "sine", 0.025); }),   // Sparkle
    micStart: safe(() => { note(700, 0, 0.09, "sine", 0.09); note(1000, 0.1, 0.1, "sine", 0.09); }),   // rising beeps
    micStop: safe(() => { note(1000, 0, 0.09, "sine", 0.09); note(700, 0.1, 0.1, "sine", 0.09); }),   // falling beeps
    rank: safe(() => { [392, 523, 659].forEach((f, i) => note(f, i * 0.12, i === 2 ? 0.5 : 0.12, "sawtooth", 0.035)); }),   // Trumpet rise: moved up in the Hall
    done: safe(() => { [392, 392, 392, 523].forEach((f, i) => note(f, i * 0.13, i === 3 ? 0.5 : 0.11, "triangle", 0.1)); }),   // Camp fanfare
  };
  const stopBeeps = sounds.micStop;
  sounds.micStop = () => { stopBeeps(); setTimeout(ambient, 900); };   // after the recording ends
  sounds.ambient = ambient;
  sounds.muted = isMuted;
  sounds.setMuted = (m) => { try { localStorage.setItem("tn-muted", m ? "1" : "0"); } catch (e) { /* ignore */ } };
  (window.TN = window.TN || {}).sounds = sounds;
  document.addEventListener("click", (e) => {
    const t = e.target && e.target.closest && e.target.closest("button, a[href], select, summary, [role=radio], [role=switch], .check-row");
    if (t && !t.disabled && t.id !== "mic-btn") sounds.click();   // the mic button has its own start and stop sounds
  }, true);
})();
