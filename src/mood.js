// Level moods: lighting + sky + fog only. Nothing here adds geometry, meshes or
// draw calls, so switching a level's mood costs nothing on the GPU.
// The values for 'night' are exactly what the game shipped with, so levels that
// use it look identical to before.

export const MOODS = {
  night: {
    clear: 0x05060f, exposure: 0.98,
    fog: { color: 0x1b1d14, near: 90, far: 430 },
    sky: { top: 0x070a1c, mid: 0x241a4e, horizon: 0xff3d7a },
    sun: { color: 0xbfd4ff, intensity: 2.1, dir: [-0.34, 0.62, -0.70] },
    hemi: { sky: 0x7f9fd8, ground: 0x1a1626, intensity: 0.8 },
    fill: { color: 0xff5c9a, intensity: 0.75 },
    key: { color: 0xdcecff, intensity: 1.15 },
    bloom: { strength: 0.11, radius: 0.42, threshold: 1.45 },
  },
  sunset: {
    clear: 0x1a0c18, exposure: 1.0,
    // warm comes from the light and the fog, never from the road material:
    // the asphalt keeps its own dark grey and only picks up the sun's tint.
    fog: { color: 0x3b2c1e, near: 120, far: 520 },
    sky: { top: 0x120a26, mid: 0x5c2442, horizon: 0xff8a3c },
    skyWeights: { glow: 0.10, sunGlow: 0.75, sunDisc: 2.4, cloud: 0.55, star: 0.15, warm: 0.55 },
    sun: { color: 0xffd9b0, intensity: 2.35, dir: [-0.82, 0.22, -0.42] },
    hemi: { sky: 0x7a5a72, ground: 0x1e1a24, intensity: 0.62 },
    fill: { color: 0xff9a5a, intensity: 0.42 },
    key: { color: 0xffe0c4, intensity: 1.1 },
    bloom: { strength: 0.10, radius: 0.42, threshold: 1.45 },
  },
  bluehour: {
    clear: 0x01040e, exposure: 1.12,
    fog: { color: 0x232a1c, near: 100, far: 460 },
    sky: { top: 0x01040e, mid: 0x0a1a30, horizon: 0x2e6a9e },
    skyWeights: { glow: 1.15, sunGlow: 0.10, sunDisc: 0.30, cloud: 0.08, star: 0.22, warm: 0.0 },
    sun: { color: 0x6fa8ff, intensity: 1.0, dir: [-0.30, 0.42, -0.85] },
    hemi: { sky: 0x2a4a7a, ground: 0x080a10, intensity: 0.7 },
    fill: { color: 0x2a6cff, intensity: 0.45 },
    key: { color: 0xb0d0ff, intensity: 1.1 },
    bloom: { strength: 0.22, radius: 0.5, threshold: 1.15 },
  },

};

// levels 1-8 keep the look the game shipped with; the variety starts after that
export function moodForLevel(n) {
  if (n <= 8) return 'night';
  if (n <= 20) return 'sunset';
  if (n <= 32) return 'bluehour';
  if (n <= 44) return 'sunset';
  return 'night';
}
