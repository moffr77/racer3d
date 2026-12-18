// Level-card artwork, drawn once per tier+level and cached as a data URL.
// Shared by the 3D level screen and the 2D one so both modes show the same cards.
const cardArts = {};

export function cardArt(tier, n) {
  const key = tier + ':' + n;
  if (cardArts[key]) return cardArts[key];
  const W = 256, H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const skies = {
    1: ['#1b1509', '#4d3812', '#c9a13a'],
    2: ['#1d1309', '#553414', '#d2a83e'],
    3: ['#1f1007', '#5c2411', '#db7f2c'],
    4: ['#211105', '#6b2c07', '#f2b84c'],
  };
  const sky = skies[tier] || skies[1];
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, sky[0]);
  grd.addColorStop(0.58, sky[1]);
  grd.addColorStop(1, sky[2]);
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const gl = g.createRadialGradient(W / 2, H * 0.72, 3, W / 2, H * 0.72, W * 0.75);
  gl.addColorStop(0, 'rgba(255,255,255,0.30)');
  gl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gl;
  g.fillRect(0, 0, W, H);
  // skyline
  let seed = (n || 1) * 7919 + tier * 131 + 13;
  const r = function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // one light temperature per difficulty: cool for مبتدئ, warming through
  // محترف and خبير, gold for أسطورة, so a run of cards is not one repeated image
  const lights = {
    1: ['rgba(175,222,255,0.95)', 'rgba(215,232,255,0.85)'],
    2: ['rgba(205,228,240,0.95)', 'rgba(255,214,150,0.9)'],
    3: ['rgba(255,206,150,0.95)', 'rgba(255,178,110,0.9)'],
    4: ['rgba(255,214,120,0.98)', 'rgba(255,196,92,0.95)'],
  };
  const lit = lights[tier] || lights[1];
  let x = -8;
  while (x < W + 12) {
    const w = 11 + r() * 24;
    const h = 24 + r() * 74;
    const y = H * 0.72 - h;
    g.fillStyle = 'rgba(5,9,22,0.94)';
    g.fillRect(x, y, w, h);
    for (let wy = y + 4; wy < H * 0.72 - 3; wy += 6) {
      for (let wx = x + 3; wx < x + w - 3; wx += 5) {
        if (r() > 0.52) {
          g.fillStyle = r() > 0.5 ? lit[0] : lit[1];
          g.fillRect(wx, wy, 2.2, 2.6);
        }
      }
    }
    x += w + 2 + r() * 7;
  }
  // road with glowing edges
  g.fillStyle = '#080b16';
  g.beginPath();
  g.moveTo(W * 0.29, H * 0.72);
  g.lineTo(W * 0.71, H * 0.72);
  g.lineTo(W * 1.1, H);
  g.lineTo(W * -0.1, H);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(232,245,255,0.85)';
  g.lineWidth = 2;
  g.setLineDash([9, 11]);
  g.beginPath();
  g.moveTo(W * 0.5, H * 0.74);
  g.lineTo(W * 0.5, H);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = tier === 4 ? 'rgba(255,205,95,0.95)' : 'rgba(120,235,255,0.95)';
  g.lineWidth = 3;
  g.shadowColor = g.strokeStyle;
  g.shadowBlur = 12;
  g.beginPath(); g.moveTo(W * 0.29, H * 0.72); g.lineTo(W * -0.1, H); g.stroke();
  g.beginPath(); g.moveTo(W * 0.71, H * 0.72); g.lineTo(W * 1.1, H); g.stroke();
  g.shadowBlur = 0;
  const url = c.toDataURL('image/jpeg', 0.84);
  cardArts[key] = url;
  return url;
}
