import { SND } from './sounds.js';

// tiny WebAudio layer: everything is synthesized data URIs decoded once.
const bufs = {};
let ctx = null, master = null, engineSrc = null, engineGain = null, scrapeSrc = null, scrapeGain = null;
let ready = false, wantEngine = false, squealSrc = null, squealGain = null;
let engineLp = null;
let musicGain = null, musicTimer = null, musicStep = 0, musicVol = 0.5, musicOn = false;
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

let musicLp = null, musicPads = null;
const CHORD_AT = [0, 4, 8, 12]; // chord changes every 4 steps (1s each)
const ARP = [0, 2, 1, 2, 0, 2, 1, 2];

function stepMusic() {
  if (!ctx || !musicGain || !musicPads) return;
  const t = ctx.currentTime + 0.15;
  const chord = Math.floor(musicStep / 4) % musicPads.length;
  const pads = musicPads[chord];
  const fade = 0.06;
  pads.forEach((g) => {
    g.gain.setTargetAtTime(musicOn ? 0.05 : 0, t, 0.35);
  });
  // a light arpeggio over the chord, quiet and slightly detuned
  const notes = [pads[0], pads[1]];
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'triangle';
  const base = 220 * Math.pow(2, (chord % 4) / 12);
  o.frequency.value = base * [1, 1.5, 2, 1.5][ARP[musicStep % 8]];
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(musicOn ? 0.03 * musicVol + 0.004 : 0, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0005, t + 0.45);
  o.connect(g); g.connect(musicLp || musicGain);
  o.start(t); o.stop(t + 0.5);
  musicStep++;
  void notes; void fade; void CHORD_AT;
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
      lp.type = 'lowpass'; lp.frequency.value = 900;
      engineLp = lp;
      engineGain = ctx.createGain(); engineGain.gain.value = 0.0;
      engineSrc.connect(lp); lp.connect(engineGain); engineGain.connect(master);
      engineSrc.start();
    } else if (!on && engineSrc) {
      try { engineSrc.stop(); } catch (e) {}
      engineSrc = null; engineGain = null; engineLp = null;
    }
  },
  engineUpdate(frac, throttle, onRoad) {
    if (!engineGain || !engineSrc) return;
    const t = ctx.currentTime;
    const rate = 0.62 + frac * 1.5;
    engineGain.gain.setTargetAtTime(0.10 + throttle * 0.14 + frac * 0.06, t, 0.08);
    engineSrc.playbackRate.setTargetAtTime(rate, t, 0.08);
    // the filter opens up with revs, so the engine hardens as it climbs
    if (engineLp) engineLp.frequency.setTargetAtTime(700 + frac * 2400 + throttle * 300, t, 0.1);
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
  // menu music: a soft four-chord pad plus a slow arpeggio, all synthesised here
  // so it needs no asset. Notes are scheduled a little ahead of the clock.
  music(on) {
    if (!ctx) return;
    musicOn = !!on;
    if (on && !musicGain) {
      musicGain = ctx.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(ctx.destination);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 1500;
      lp.connect(musicGain);
      musicLp = lp;
      // A minor / F / C / G, two voices each: a root and a fifth
      const chords = [[110, 164.81], [87.31, 130.81], [130.81, 196], [98, 146.83]];
      musicPads = chords.map((pair) => pair.map((f) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0;
        o.connect(g); g.connect(lp); o.start();
        return g;
      }));
      musicTimer = setInterval(stepMusic, 250);
      stepMusic();
    }
    if (musicGain) musicGain.gain.setTargetAtTime(on ? 0.16 * musicVol : 0, ctx.currentTime, 0.7);
    if (!on && musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  },
  setMusicVolume(v) {
    musicVol = Math.max(0, Math.min(1, v));
    if (musicGain && musicOn) musicGain.gain.setTargetAtTime(0.16 * musicVol, ctx.currentTime, 0.2);
  },
  // lap chime: a short two-note rise, the same on every lap
  lap() {
    if (!ctx || !master) return;
    const t0 = ctx.currentTime;
    [784, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.12);
      g.gain.linearRampToValueAtTime(0.22, t0 + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.12 + 0.5);
      o.connect(g); g.connect(master);
      o.start(t0 + i * 0.12); o.stop(t0 + i * 0.12 + 0.55);
    });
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
