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
    // Time limit is tied to how fast the rivals actually drive, not to a fixed
    // number: the old 62 - tier*3.4 - (i%5)*0.6 formula fell below the AI's own
    // pace by level 14, which made seven levels unwinnable.
    // RIVAL_SLOW_LAP / RIVAL_FAST_LAP are measured in game (level 50, 60 s of
    // driving): slowest rival 63.1 s/lap, fastest 59.3 s/lap.
    const RIVAL_SLOW_LAP = 63.1;
    const RIVAL_FAST_LAP = 59.3;
    const tierFactor = [1.15, 1.12, 1.08, 1.05][tier - 1];
    const byPace = laps * RIVAL_SLOW_LAP * tierFactor;
    // safety net: a level must always allow at least 5% more time than the
    // fastest rival's own lap pace, so no future tuning can make it impossible
    const floor = laps * RIVAL_FAST_LAP * 1.05;
    const place = tier === 1 ? Math.min(rivals + 1, i <= 3 ? rivals + 1 : 3) : tier === 2 ? 2 : 1;
    let kind = 'place';
    if (i % 7 === 0) kind = 'time';
    if (i % 11 === 0) kind = 'clean';
    // The clock stops the race on every level now, so a place level's limit has
    // to be generous: its goal is position, and the limit only has to catch a
    // player who parks or gets lost. Twice the slowest rival's lap leaves room
    // for a deliberately slow lap; time and clean levels keep their own target.
    const timeLimit = kind === 'place'
      ? Math.round(laps * RIVAL_SLOW_LAP * 3)
      : Math.round(Math.max(byPace, floor));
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
    if (!raw) return { unlocked: 1, stars: {}, best: {} };
    const p = JSON.parse(raw);
    if (!p || typeof p.unlocked !== 'number') return { unlocked: 1, stars: {}, best: {} };
    // best is new: a save written before it simply has no times yet
    return { unlocked: p.unlocked, stars: p.stars || {}, best: p.best || {} };
  } catch (e) {
    return { unlocked: 1, stars: {}, best: {} };
  }
}

export function saveProgress(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
}

// 1..3 stars from finishing place, time and cleanliness
export function scoreRun(level, place, totalTime, crashed) {
  if (level.kind === 'time') {
    // inside the limit = 3, within 6% = 2, within 12% = 1
    if (totalTime <= level.timeLimit) return 3;
    if (totalTime <= level.timeLimit * 1.06) return 2;
    return totalTime <= level.timeLimit * 1.12 ? 1 : 0;
  }
  if (place === 1) return crashed ? 2 : 3;
  if (place <= 2) return 2;
  if (place <= 3) return 1;
  return 0;
}

export function isWin(level, place, totalTime) {
  // a timed run still passes up to 12% over the limit, with fewer stars: the
  // star bands (3 / 6% / 12%) are what separates a clean run from a scraped one
  if (level.kind === 'time') return totalTime <= level.timeLimit * 1.12;
  if (level.kind === 'clean') return place <= level.place && totalTime <= level.timeLimit * 1.12;
  return place <= level.place;
}
