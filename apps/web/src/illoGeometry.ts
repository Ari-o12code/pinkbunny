// Where the intro picture's parts sit, in its 400 by 220 viewBox, so tests can check the bunny's path.
export const PHONE_RIGHT = 106;
export const BANK_LEFT = 260;
/** How far the bunny drawing reaches left and right of its centre, coin included. */
export const BUNNY_SPAN = { left: -31, right: 21 };
/** From the bunny's centre down to the soles of its feet. */
export const FEET = 23;
// The dashed line starts beside the phone and ends beside the bank, so a bunny on it covers neither.
export const TRAIL = "M140 118 C 170 62, 208 62, 236 112";
// The bunny's centre rides FEET above the line, so its feet stay on the dashes.
export const HOP = "M140 95 C 170 39, 208 39, 236 89";
