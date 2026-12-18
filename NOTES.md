# RACER 3D — state after the 1.4.9 round

## Published
- GitHub release tag **v1.4.9** holds `racer3d-1.4.8.apk` (md5 33bc1575b1f12fea6052b002d0ce9110, versionCode 36, versionName 1.4.8).
- Tag v1.4.8 was already taken by an old empty release (2026-12-16). Do not touch it.
- Next build: bump to versionCode 37 / versionName 1.5.0 so file name, tag and internal version agree.

## Fixed this round
- Autopilot steering sign was inverted (`yawRate = -1.05 * steer`): rawSteer now negates the heading error. Autopilot laps at ~47 m/s, 48 s/lap.
- Result screen clock is `scoreClock()` (mm:ss, Arabic-Indic, colon) in both main.js and fallback.js; win title is «خلصت السباق!».
- HUD: pause top-left, minimap under it, pos/lap pill top-centre, speed/time top-right.

## Test harness (all in /tmp/work, workspace box)
- `hud2.js` — HUD rects/overlaps at any viewport (env W,H,DPR,MODE=soft|3d,SHOT).
- `fullrace.js` — full fallback race via `window.__soft` (autopilot + real finish), ~60 s.
- `race3d.js` — full 3D race via `window.__game` (`tick(1/60,60)` loop, ~10 s of sim work).
- `result.js` — result-screen layout check.
Note: SwiftShader runs at 2-3 fps, so the 3D frame loop is 8% speed; always drive 3D tests through `__game.tick`.

## Next: track variety (biggest item)
`src/track.js` builds the circuit: `buildTrack(scene)` samples a closed Catmull-Rom curve into `S[i] = {p, t, r, dist, bank, turn}` (N=900) and returns `{samples, N, totalLength, halfWidth, curve}`.
Plan:
1. Zone table by normalized distance: tunnel 0.42-0.52, bridge 0.68-0.78 (verify against actual sample layout first).
2. Tunnel: arch frames every ~8 m (radius > halfWidth + 2, apex >= 6 m above road), side walls, ceiling lights every 12 m. Must not clip the chase camera (camera sits behind/above the car).
3. Bridge: side railings (posts + two rails) plus support pillars dropping to y=0; keep the existing elevation profile.
4. Verify with `__game.teleport(idx)` + screenshot at the zone, and a full `tick` race to confirm nothing blocks the racing line.

## Car detail (after the track)
Fallback sprite is decent now; the 3D car (car.js / glb) needs wheel detail and a brake-light glow.

## 1.9.0 state (published) + open diagnosis
- v1.9.0 = v1.8.1 with 3D back as the default renderer. Fog experiment (near 70 / far 330, dark colour) was tried and REVERTED: it made the flat lavender ground field more visible, not less.
- Screenshots: /tmp/work/shots/v190-1600.png (1600x720, idx 400 corner), v190-3d-360.png, fog-1600.png (the rejected fog run).
- OPEN BUG (top priority): off-track ground reads as one flat lavender field from the barrier to a hard horizon line, worst at 16:9 wide, invisible in portrait.
  Evidence gathered: raycast from the camera at idx 400 hits a BufferGeometry (1802 verts) 24 m ahead and ConeGeometry trees at ~96 m. The apron (terrain mesh) has world-scale UVs (1 tile per 14 m) and a near-white speckle texture multiplied by dark vertex colours (0x171a26..0x242a3c); the far plate is 0x5d6a88 with the same texture, now pinned at minSampleY-6.
  Next step: verify WHICH mesh is the visible field (hide terr / plate one at a time via scene traversal), then give that mesh a real ground material (grass/dirt with visible clumps at 3-6 m scale), and add vertical props between barrier and horizon.
- Parent's remaining list for 2.0: ground surface, props on the ground, fog tinted to ground colour, lamp posts reaching the ground, speed streaks confined to the road, cyan smear on the north barrier in portrait, landscape road too wide (~10 car widths), 2D-mode polish (glass not a black rectangle, wheels, shadow, clean ground).
