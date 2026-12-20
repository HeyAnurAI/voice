/**
 * The logo's drawing: Anur's sphere, speaking. Paper-white dots on a black disc (as Anur's
 * mark), inside the sphere's outline and lit as it is, in seven bars that rise and fall like
 * a voice. `heights` moves the bars, 0 to 1 of the sphere's height where each stands: the
 * talk page's orb is the logo, speaking. In a 64 box; no DOM, so a script can draw it too.
 */

/** The bars at rest: the logo. */
export const LOGO_HEIGHTS: readonly number[] = [0.42, 0.7, 0.95, 0.62, 0.86, 0.5, 0.34];

export type LogoDot = { cx: number; cy: number; r: number; fill: string };

/** Paper white faded into the black disc, as a solid colour: some renderers drop fill-opacity. */
const onDisc = (o: number) =>
  "#" +
  [0xf8, 0xf6, 0xf1]
    .map((c) =>
      Math.round(c * Math.max(0, Math.min(1, o)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
const f = (v: number) => +(v * 4).toFixed(2);

export function logoDots(heights: readonly number[] = LOGO_HEIGHTS): LogoDot[] {
  const dots: LogoDot[] = [];
  heights.forEach((height, c) => {
    const x = -0.78 + (c / (heights.length - 1)) * 1.56;
    const half = Math.sqrt(1 - x * x) * Math.max(0, Math.min(1, height));
    const rows = Math.max(1, Math.round(half / 0.17));
    for (let k = -rows; k <= rows; k++) {
      const y = (k / rows) * half;
      // The sphere's light, from the upper left: the side facing it nearer, larger, brighter.
      const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      const d = Math.min(1, Math.max(0, 0.5 + 0.5 * (z * 0.8 - x * 0.25 + y * 0.3)));
      dots.push({
        cx: f(8 + x * 6.6),
        cy: f(8 - y * 6.6),
        r: f(0.2 + d * 0.36),
        fill: onDisc(0.42 + d * 0.58),
      });
    }
  });
  return dots;
}

/** The logo as an SVG document. */
export function logoSvg(heights?: readonly number[]): string {
  const dots = logoDots(heights)
    .map(
      (d) =>
        `<circle cx="${String(d.cx)}" cy="${String(d.cy)}" r="${String(d.r)}" fill="${d.fill}"/>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30"/>${dots}</svg>`;
}
