// 50 levels: each one is a short race with its own challenge.
// Generated from a compact table so the difficulty curve stays smooth.

const KEY = 'racer3d_progress_v1';

// tiers: 1-10 rookie, 11-25 pro, 26-40 expert, 41-50 legend
export function makeLevels() {
  const out = [];
  for (let i = 1; i <= 50; i++) {
    const tier = i <= 10 ? 1 : i <= 25 ? 2 : i <= 40 ? 3 : 4;
    const laps = i <= 5 ? 1 : i <= 20 ? 2 : i <= 40 ? 3 : 4;
    const rivals = Math.min(2 + Math.floor((i - 1) / 6), 5);
    // target time per lap gets tighter as levels go up
    const lapTarget = 62 - tier * 3.4 - (i % 5) * 0.6;
    const timeLimit = Math.round((lapTarget + 6) * laps);
    const place = tier === 1 ? Math.min(rivals + 1, i <= 3 ? rivals + 1 : 3) : tier === 2 ? 2 : 1;
    let kind = 'place';
    if (i % 7 === 0) kind = 'time';
    if (i % 11 === 0) kind = 'clean';
    out.push({
      n: i,
      tier,
      laps,
      rivals,
      timeLimit,
      place,
      kind,
      name: levelName(i, tier),
    });
  }
  return out;
}

function levelName(i, tier) {
  const t = ['مبتدئ', 'محترف', 'خبير', 'أسطورة'][tier - 1];
  return t + ' ' + i;
}

export function loadProgress() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { unlocked: 1, stars: {} };
    const p = JSON.parse(raw);
    if (!p || typeof p.unlocked !== 'number') return { unlocked: 1, stars: {} };
    return { unlocked: p.unlocked, stars: p.stars || {} };
  } catch (e) {
    return { unlocked: 1, stars: {} };
  }
}

export function saveProgress(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
}

// 1..3 stars from finishing place, time and cleanliness
export function scoreRun(level, place, totalTime, crashed) {
  if (level.kind === 'time') {
    if (totalTime <= level.timeLimit) return place === 1 ? 3 : 2;
    return totalTime <= level.timeLimit * 1.12 ? 1 : 0;
  }
  if (place === 1) return crashed ? 2 : 3;
  if (place <= 2) return 2;
  if (place <= 3) return 1;
  return 0;
}

export function isWin(level, place, totalTime) {
  if (level.kind === 'time') return totalTime <= level.timeLimit;
  if (level.kind === 'clean') return place <= level.place && totalTime <= level.timeLimit;
  return place <= level.place;
}
