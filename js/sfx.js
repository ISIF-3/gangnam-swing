// Sound effects, synthesized with Web Audio
import { S } from './settings.js';

// ====================================================================
// Sound: every effect is synthesized with Web Audio (filtered noise and simple tones), no sound files
// ====================================================================
export const sfx = (() => {
  let ctx = null, out = null, noise = null, wind = null;
  function init() {                                         // browsers only allow audio after a click
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    out = ctx.createGain(); out.gain.value = S.volume / 100;
    const comp = ctx.createDynamicsCompressor(); out.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // wind: looping noise through a band-pass whose loudness and pitch follow the speed
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.6; bp.frequency.value = 300;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(bp); bp.connect(g); g.connect(out); src.start();
    wind = { bp, g };
  }
  const env = (g, t, a, peak, dur) => {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  };
  function hiss({ type = 'bandpass', f0, f1 = f0, q = 1, peak, dur, a = 0.004, delay = 0 }) {   // filtered noise burst
    if (!ctx || peak < 0.002) return;
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, a, peak, dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }
  function tone({ type = 'sine', f0, f1 = f0, peak, dur, a = 0.004, delay = 0 }) {             // pitch-swept tone
    if (!ctx || peak < 0.002) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, a, peak, dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  return {
    init, get ctx() { return ctx; },
    shoot() { hiss({ f0: 4200, f1: 900, q: 2.5, peak: 0.3, dur: 0.15 }); tone({ type: 'triangle', f0: 1500, f1: 420, peak: 0.05, dur: 0.12 }); },
    attach() { hiss({ type: 'lowpass', f0: 3000, f1: 300, q: 0.7, peak: 0.35, dur: 0.06, a: 0.001 }); tone({ f0: 210, f1: 95, peak: 0.22, dur: 0.11 }); },
    release() { hiss({ f0: 900, f1: 2400, q: 1.2, peak: 0.07, dur: 0.14, a: 0.03 }); },
    yank() { hiss({ f0: 500, f1: 3800, q: 1.5, peak: 0.25, dur: 0.22, a: 0.02 }); tone({ f0: 130, f1: 60, peak: 0.25, dur: 0.18 }); },
    jump() { hiss({ type: 'lowpass', f0: 1200, f1: 500, q: 0.7, peak: 0.06, dur: 0.1 }); },
    step(k) { hiss({ type: 'lowpass', f0: 900 + 600 * k, f1: 200, q: 0.8, peak: 0.03 + 0.07 * k, dur: 0.07, a: 0.002 }); },
    land(k) { hiss({ type: 'lowpass', f0: 900, f1: 120, q: 0.7, peak: 0.12 + 0.3 * k, dur: 0.18 + 0.12 * k, a: 0.002 }); tone({ f0: 120, f1: 42, peak: 0.15 + 0.4 * k, dur: 0.22 + 0.1 * k }); },
    roll() { hiss({ f0: 700, f1: 300, q: 0.8, peak: 0.1, dur: 0.45, a: 0.05, delay: 0.05 }); },
    bump(k) { hiss({ type: 'lowpass', f0: 1500, f1: 150, q: 0.6, peak: 0.2 + 0.3 * k, dur: 0.2, a: 0.001 }); tone({ f0: 90, f1: 40, peak: 0.3 + 0.3 * k, dur: 0.25 }); },
    coin(gem) {
      const notes = gem ? [1046, 1318, 1568, 2093] : [1318, 1976];
      notes.forEach((f, i) => tone({ type: 'triangle', f0: f, peak: 0.12, dur: gem ? 0.35 : 0.25, delay: i * 0.07 }));
    },
    combo() { [784, 1175].forEach((f, i) => tone({ type: 'triangle', f0: f, peak: 0.08, dur: 0.3, delay: i * 0.09 })); },
    hurt(k) { tone({ type: 'sawtooth', f0: 320, f1: 140, peak: 0.05 + 0.08 * k, dur: 0.18 }); hiss({ type: 'lowpass', f0: 1200, f1: 200, q: 0.7, peak: 0.1 + 0.15 * k, dur: 0.15 }); },
    heal() { [523, 659, 784].forEach((f, i) => tone({ type: 'sine', f0: f, peak: 0.1, dur: 0.22, delay: i * 0.06 })); },
    down() { tone({ type: 'triangle', f0: 440, f1: 110, peak: 0.12, dur: 0.9 }); },
    honk(near = 1) {
      if (!ctx || near < 0.05) return;
      const t = ctx.currentTime;
      for (const f of [392, 494]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.035 * near, t + 0.02); g.gain.setValueAtTime(0.035 * near, t + 0.32); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.45); }
    },
    cheer() { hiss({ f0: 1800, f1: 2600, q: 0.5, peak: 0.06, dur: 0.9, a: 0.15 }); [880, 1320].forEach((f, i) => tone({ type: 'triangle', f0: f, peak: 0.04, dur: 0.2, delay: 0.1 + i * 0.12 })); },
    oof() { tone({ type: 'sine', f0: 260, f1: 150, peak: 0.12, dur: 0.22 }); hiss({ type: 'lowpass', f0: 800, f1: 200, q: 0.6, peak: 0.12, dur: 0.15 }); },
    beep(go) { tone({ type: 'triangle', f0: go ? 1320 : 660, peak: 0.14, dur: go ? 0.5 : 0.16 }); },
    ring() { tone({ type: 'triangle', f0: 988, f1: 1480, peak: 0.1, dur: 0.18 }); hiss({ f0: 2500, f1: 6000, q: 1, peak: 0.05, dur: 0.15 }); },
    finish() { [784, 988, 1175, 1568].forEach((f, i) => tone({ type: 'triangle', f0: f, peak: 0.12, dur: i === 3 ? 0.7 : 0.25, delay: i * 0.11 })); },
    crash() { tone({ type: 'sawtooth', f0: 220, f1: 80, peak: 0.06, dur: 0.35 }); },
    // every frame: wind grows with speed (a little louder when falling or in first person)
    update(speed, on) {
      if (!ctx) return;
      const t = ctx.currentTime, k = on ? Math.min(1, Math.max(0, (speed - 3) / 35)) : 0;
      out.gain.setTargetAtTime(S.volume / 100, t, 0.05);
      wind.g.gain.setTargetAtTime(0.32 * k ** 1.6, t, 0.12);
      wind.bp.frequency.setTargetAtTime(220 + speed * 22, t, 0.15);
    },
  };
})();
