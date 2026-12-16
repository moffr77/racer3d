import { SND } from './sounds.js';

// tiny WebAudio layer: everything is synthesized data URIs decoded once.
const bufs = {};
let ctx = null, master = null, engineSrc = null, engineGain = null, scrapeSrc = null, scrapeGain = null;
let ready = false, wantEngine = false, squealSrc = null, squealGain = null;
let musicGain = null;
const pending = [];

function mkCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(ctx.destination);
  return ctx;
}

function b64(buf) {
  const bin = atob(buf.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export const sfx = {
  init() {
    if (ready) { if (ctx && ctx.state === 'suspended') ctx.resume(); return; }
    if (!mkCtx()) return;
    let left = 0;
    for (const k in SND) {
      left++;
      ctx.decodeAudioData(b64(SND[k])).then((b) => {
        bufs[k] = b;
        if (--left === 0) {
          ready = true;
          if (wantEngine) sfx.engine(true);
          // anything asked for before the buffers were ready plays now
          while (pending.length) { const [n, v, r] = pending.shift(); sfx.play(n, v, r); }
        }
      }).catch(() => { left--; });
    }
  },
  play(name, vol = 1, rate = 1) {
    if (!ready || !ctx || !bufs[name]) {
      if (pending.length < 8) pending.push([name, vol, rate]);
      return;
    }
    const s = ctx.createBufferSource();
    s.buffer = bufs[name];
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol;
    s.connect(g); g.connect(master);
    s.start();
  },
  engine(on) {
    wantEngine = !!on;
    if (!ctx || !bufs.engine) return;
    if (on && !engineSrc) {
      engineSrc = ctx.createBufferSource();
      engineSrc.buffer = bufs.engine;
      engineSrc.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 1200;
      engineGain = ctx.createGain(); engineGain.gain.value = 0.0;
      engineSrc.connect(lp); lp.connect(engineGain); engineGain.connect(master);
      engineSrc.start();
    } else if (!on && engineSrc) {
      try { engineSrc.stop(); } catch (e) {}
      engineSrc = null; engineGain = null;
    }
  },
  engineUpdate(frac, throttle, onRoad) {
    if (!engineGain || !engineSrc) return;
    const t = ctx.currentTime;
    const rate = 0.62 + frac * 1.5;
    engineGain.gain.setTargetAtTime(0.10 + throttle * 0.14 + frac * 0.06, t, 0.08);
    engineSrc.playbackRate.setTargetAtTime(rate, t, 0.08);
    if (scrapeGain) scrapeGain.gain.setTargetAtTime(onRoad ? 0 : Math.min(0.35, frac * 0.5), t, 0.06);
  },
  // tyre squeal while cornering hard on the tarmac (reuses the scrape sample
  // played faster and quieter, which reads as a squeal)
  squeal(on, frac) {
    if (!ctx || !bufs.scrape) return;
    if (on && !squealSrc) {
      squealSrc = ctx.createBufferSource();
      squealSrc.buffer = bufs.scrape;
      squealSrc.loop = true;
      squealSrc.playbackRate.value = 1.42;
      squealGain = ctx.createGain();
      squealGain.gain.value = 0;
      squealSrc.connect(squealGain); squealGain.connect(master);
      squealSrc.start();
    } else if (!on && squealSrc) {
      try { squealSrc.stop(); } catch (e) {}
      squealSrc = null; squealGain = null;
    }
    if (squealGain) {
      squealGain.gain.setTargetAtTime(0.05 + Math.max(0, frac - 0.35) * 0.16, ctx.currentTime, 0.07);
    }
  },
  // master volume for every one-shot and loop effect (0..1)
  setVolume(v) {
    if (master) master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ctx.currentTime, 0.05);
  },
  // a slow four-note pad for the menus, built from oscillators so it needs no asset
  music(on) {
    if (!ctx) return;
    if (on && !musicGain) {
      musicGain = ctx.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(ctx.destination);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 820;
      lp.connect(musicGain);
      [110, 164.81, 220, 164.81].forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = i % 2 ? 'triangle' : 'sine';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.16 / (i + 1);
        o.connect(g); g.connect(lp); o.start();
      });
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lg = ctx.createGain();
      lg.gain.value = 0.03;
      lfo.connect(lg); lg.connect(musicGain.gain); lfo.start();
    }
    if (musicGain) musicGain.gain.setTargetAtTime(on ? 0.05 : 0, ctx.currentTime, 0.8);
  },
  scrape(on) {
    if (!ctx || !bufs.scrape) return;
    if (on && !scrapeSrc) {
      scrapeSrc = ctx.createBufferSource();
      scrapeSrc.buffer = bufs.scrape;
      scrapeSrc.loop = true;
      scrapeGain = ctx.createGain(); scrapeGain.gain.value = 0;
      scrapeSrc.connect(scrapeGain); scrapeGain.connect(master);
      scrapeSrc.start();
    } else if (!on && scrapeSrc) {
      try { scrapeSrc.stop(); } catch (e) {}
      scrapeSrc = null; scrapeGain = null;
    }
  },
};
