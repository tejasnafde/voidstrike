import type { ShipClassId, Team } from '../../../shared/types';

// The Helios Vanguard paint, laid over the baked hull in the shader: clean cool white,
// blocks of deep navy edged in gold, and thin lit strips in the team colour. Everything is
// placed in metres on the ship. It reads the paint already in the picture, so seams, dirt
// and chips show through, and it needs no texture of its own.
// Umbra keeps its paint: number 0 skips all of this.

const SHIPS: Record<ShipClassId, number> = { interceptor: 1, fighter: 2, bomber: 3 };

/** The shader's uLivery. A carrier takes any number but 0. */
export const liveryOf = (team: Team, cls?: ShipClassId): number => (team === 0 ? (cls ? SHIPS[cls] : 4) : 0);

/**
 * paintHull() recolours in place. d: metres to the nearest navy block, negative inside.
 * strip: metres to the nearest lit strip's centre line. line: width of the gold edge.
 * at: the place d and strip were measured, in metres.
 */
const PAINT = /* glsl */ `
uniform int uLivery;
float gLit = 0.0;
vec3 LIT = vec3(0.10, 0.80, 1.35);
const vec3 GOLD = vec3(1.0, 0.54, 0.06);
float cover(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-4), 0.0, 1.0); }
void paintHull(inout vec3 color, inout float rough, inout float metal, float d, float strip, float line, vec3 at) {
  float light = dot(color, vec3(0.3333)) / 0.44;
  float paint = 1.0 - smoothstep(0.2, 0.5, metal);
  // Red and orange are never hull paint: stencils, warning marks and the pilot's suit keep them.
  paint *= 1.0 - smoothstep(0.36, 0.26, color.g / max(color.r, 1e-3)) * smoothstep(0.05, 0.12, color.r);
  // Gold is the only paint with much red, half as much green and hardly any blue.
  float gold = smoothstep(0.42, 0.28, color.b / max(color.r, 1e-3)) * smoothstep(0.3, 0.42, color.g / max(color.r, 1e-3)) * smoothstep(0.05, 0.15, color.r);
  // Where gold paint is worn to the metal, its colour still fills whole 4 x 4 blocks of the picture: teeth.
  color = mix(color, vec3(dot(color, vec3(0.3333))), gold * (1.0 - paint));
  // Lifts the dust off light paint. Dark plates and machinery stay dark, or the ship goes flat.
  float tone = mix(light, sqrt(light), 0.6 * smoothstep(0.35, 0.7, light));
  float navy = cover(d) * (1.0 - gold);
  gold = max(gold, cover(d - line) - cover(d)) * smoothstep(0.1, 0.25, light);
  gold = min(gold, 1.0);
  vec3 c = vec3(0.54, 0.56, 0.59) * tone;
  c = mix(c, vec3(0.009, 0.021, 0.066) * (0.4 + 0.8 * light), navy);
  c = mix(c, GOLD * (0.35 + 0.65 * tone), gold);
  color = mix(color, c, paint * smoothstep(0.04, 0.16, light));
  // A carrier's flat sides would turn pale in the sun if its navy shone like a fighter's.
  rough = mix(rough, mix(rough * 0.8, (uLivery == 4 ? 0.55 : 0.3) + 0.25 * rough, navy), paint);
  // No smoother than this, or the sun in it blooms. The carrier's flat bands catch all of it at once.
  rough = mix(rough, (uLivery == 4 ? 0.50 : 0.28) + 0.2 * rough, gold * paint);
  metal = mix(metal, 0.78, gold * paint);
  // A surface that runs along a strip would light up as a blob, so only one that crosses it is lit.
  float slope = length(vec2(dFdx(strip), dFdy(strip))) / max(length(vec2(length(dFdx(at)), length(dFdy(at)))), 1e-5);
  gLit = cover(abs(strip) - line * 0.45) * paint * smoothstep(0.3, 0.5, slope);
  // Metal is black where it has nothing to reflect: a little warmth keeps the gold gold in shade.
  float lift = 0.075 * gold * paint * (1.0 - gLit);
  LIT = LIT * gLit + GOLD * lift;
  gLit = 1.0;
}`;

/** Needs vPaint: the place on the ship at rest, in metres. */
export const SHIP_LIVERY = /* glsl */ `
varying vec3 vPaint;
${PAINT}
void livery(inout vec3 color, inout float rough, inout float metal) {
  if (uLivery == 0) return;
  float x = abs(vPaint.x), y = vPaint.y, z = vPaint.z;
  float d, wing, spine;
  // How deep inside a gun pod or boom: the wing's strip stops there.
  float pod = -1.0;
  if (uLivery == 1) {
    // Needle nose, glare deck, spine.
    d = min(max(z + 5.35, x - 0.4), max(max(x - 0.3, 0.12 - y), max(z + 2.9, -5.4 - z)));
    spine = max(max(x - 0.2, 0.5 - y), max(0.1 - z, y - 1.12));
    // The high rear wings, then a chevron on the front ones.
    wing = max(max(1.9 - 0.45 * x - y, 1.2 - x), x - 3.85);
    d = min(d, max(max(z + 2.0 - 0.637 * x, -0.36 - y), max(max(1.35 - x, x - 3.85), y - 0.3)));
    // Intake lips, tail collar, tip pods.
    d = min(d, max(max(abs(z + 0.55) - 0.28, abs(x - 0.95) - 0.38), abs(y - 0.16) - 0.42));
    d = min(d, min(max(abs(z - 3.55) - 0.55, max(x - 1.4, abs(y) - 0.98)), 4.86 - x));
  } else if (uLivery == 2) {
    // Cowl, glare deck, spine up to the fin.
    d = min(max(abs(z + 5.72) - 1.0, x - 1.1), max(max(x - 0.42, 0.45 - y), max(z + 2.05, -4.9 - z)));
    spine = max(max(x - 0.24, 0.6 - y), max(1.4 - z, y - 1.15));
    // Fin tip and the outer wings, cut along the sweep.
    d = min(d, max(x - 0.4, 2.3 + 0.2 * (z - 5.5) - y));
    wing = 5.35 + 0.28 * (z - 0.8) - x;
    // Leading edges, gun pods, tail collar, lower fins.
    d = min(d, max(max(z + 0.55, -0.5 - y), max(1.55 - x, x - 4.0)));
    pod = 0.55 - abs(x - 4.5);
    d = min(d, max(z + 1.5, abs(x - 4.5) - 0.5));
    d = min(d, min(max(abs(z - 5.45) - 0.5, max(x - 1.6, abs(y) - 0.85)), max(max(y + 1.0, 3.4 - z), x - 2.0)));
  } else {
    // Nose collar, spine with its turret, tail.
    d = max(abs(z + 9.2) - 0.5, x - 1.8);
    spine = max(max(x - 0.42, 0.95 - y), max(-6.2 - z, y - 2.2));
    d = min(d, max(max(7.2 - z, x - 1.85), abs(y) - 1.4));
    // Tailplane and fin tips, outer wings cut along the sweep.
    d = min(d, max(2.3 - y, x - 6.2));
    wing = 7.3 + 0.28 * (z - 1.0) - x;
    // Boom noses and leading edges.
    pod = 1.1 - abs(x - 5.5);
    d = min(d, max(z + 3.4, abs(x - 5.5) - 1.0));
    d = min(d, max(max(z + 2.1, -0.75 - y), max(1.85 - x, x - 4.75)));
  }
  float line = uLivery == 3 ? 0.075 : 0.055;
  // Signed, or the slope would read as flat along the middle of the strip.
  float strip = spine + line * 1.8;
  if (pod <= 0.0 && abs(wing + line * 3.0) < abs(strip)) strip = wing + line * 3.0;
  paintHull(color, rough, metal, min(d, min(wing, spine)), strip, line, vPaint);
}`;

/** Needs vHull and vRole. Only the hull has blocks; what stands on it takes the colours. */
export const CAPITAL_LIVERY = /* glsl */ `
${PAINT}
void livery(inout vec3 color, inout float rough, inout float metal) {
  if (uLivery == 0) return;
  float x = abs(vHull.x), y = vHull.y, h = abs(vHull.y), z = vHull.z;
  float d = 1e3, strip = 1e3;
  if (uRole == 1) {
    // Prow, a collar on the fore hull, engine housings.
    d = min(z + 345.0, min(max(abs(z + 198.0) - 22.0, h - 52.0), max(326.0 - z, h - 40.0)));
    // Belts of decks along the hangar block and the aft hull: their windows glow out of the dark.
    float belt = max(max(abs(h - 45.0) - 6.5, 88.0 - x), abs(z + 40.0) - 98.0);
    belt = min(belt, max(max(abs(y + 5.0) - 22.0, abs(x - 90.0) - 11.0), 91.0 - z));
    // Around the hangar mouths up to the roof, and a chevron across it.
    // 36.5 is just off the hangar deck (36), so its edge gets the gold line as a sill.
    float roof = abs(z - 2.0 + 0.45 * x) - 19.0;
    d = min(d, max(max(82.0 - x, 36.5 - h), max(abs(z + 40.0) - 98.0, h - 74.0)));
    // The aft hull back to the engines, cut on a slant that rises from the deck belt.
    float aft = 190.0 + 1.4 * max(h - 17.0, 0.0) - z;
    d = min(d, min(belt, min(max(roof, max(60.0 - h, abs(z + 40.0) - 96.0)), max(aft, max(x - 98.0, h - 66.0)))));
    // Only the cuts are lit, not the limits that keep a block on its own part of the ship.
    strip = belt + 3.0;
    if (h > 60.0 && x < 82.0 && z < 56.0 && abs(roof + 4.0) < abs(strip)) strip = roof + 4.0;
    if (h > 19.0 && h < 66.0 && x < 98.0 && abs(aft + 4.0) < abs(strip)) strip = aft + 4.0;
    // Wing ends, tower shaft.
    d = min(d, max(152.0 - x, h - 30.0));
    d = min(d, max(abs(y - 118.0) - 26.0, x - 40.0));
  } else if (abs(vRole - 2.0) < 0.5) {
    // The engine bells, all but the hot rim.
    d = z - 20.0;
  }
  paintHull(color, rough, metal, d, strip, 1.1, vHull);
}`;
