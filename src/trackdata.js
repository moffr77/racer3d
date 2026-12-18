// Track control points, shared by the 3D track and the Canvas-2D fallback so
// both modes race the same circuit. [x, y, z] with y as elevation.
export const CONTROL = [
  [0, 0, 0],
  [130, 0.5, -26],
  [232, 5, -96],
  [262, 11, -196],
  [214, 15, -292],
  [120, 13, -336],
  [18, 8, -300],
  [-44, 4, -214],
  [-128, 2, -246],
  [-232, 1, -318],
  [-322, 3, -256],
  [-352, 8, -146],
  [-322, 13, -40],
  [-236, 10, 44],
  [-136, 4, 62],
  [-52, 1, 40],
];

export const HALF_WIDTH = 4.6;
