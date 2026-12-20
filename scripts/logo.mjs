/**
 * Writes the logo, brand/logo.svg, from its drawing in src/logo.ts: the same one the talk
 * page's orb moves.
 *
 *   node scripts/logo.mjs
 */
import { writeFileSync } from "node:fs";
import { logoSvg } from "../src/logo.ts";

writeFileSync("brand/logo.svg", `${logoSvg()}\n`);
