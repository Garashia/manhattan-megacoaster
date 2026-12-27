import { KIND, HEART, CLEAR } from './route.js';

// Track never runs through track. For whoever edits the course, not for the riders: the tests fail on a conflict, and
// `?dev` (dev.js) shows them. Plain arithmetic, no three.js.
//
// Each leg is a time of its own, and only the track of the time you are in exists (show.js), so track is compared with
// the rest of its own leg. How much room a stretch needs is its `clear` (metres between ride lines; course.js can set
// it like any other state). Of two stretches that meet the greater wins, so a near miss on purpose is lowered on both.

const NEIGHBOUR = 45; // closer than this along the line (beyond the room needed) it is the same piece of track
const FAR = 99;
const COLUMN = { step: 48, tallest: 135, room: 6.5 }; // spacing; higher than this the track floats; distance from other track

const elementAt = (route, s) => { let name = ''; for (const m of route.marks) { if (m.s > s) break; if (m.type === 'title') name = m.name; } return name; };

// Samples of a leg in cubes, to look up what is near a point
function grid(route, leg, size, every = 1) {
  const cells = new Map(), P = route.pos, key = (x, y, z) => `${Math.floor(x / size)},${Math.floor(y / size)},${Math.floor(z / size)}`;
  for (let i = leg.start; i <= leg.end; i += every) {
    const k = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  return (x, y, z, visit) => {
    const a = Math.floor(x / size), b = Math.floor(y / size), c = Math.floor(z / size);
    for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (let k = c - 1; k <= c + 1; k++) for (const n of cells.get(`${i},${j},${k}`) || []) visit(n);
  };
}

/**
 * Where two stretches of a leg come closer than they may, worst first, and the closest any two come at all.
 * Returns { conflicts: [{ a, b, distance, need, names, at }], closest: the same for the tightest pass that is allowed,
 * margin: metres to spare at every sample (FAR where nothing is near) }
 */
function findConflicts(route) {
  const P = route.pos, conflicts = [], margin = new Float32Array(route.count).fill(FAR);
  let closest = null;
  for (const leg of route.legs) {
    let widest = CLEAR;
    for (let i = leg.start; i <= leg.end; i++) widest = Math.max(widest, route.clear[i]);
    const near = grid(route, leg, Math.max(widest, 14));
    let open = null;
    for (let i = leg.start; i <= leg.end; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      let best = null;
      near(x, y, z, (j) => {
        const need = Math.max(route.clear[i], route.clear[j]);
        if (j - i < NEIGHBOUR + need || (route.kind[i] !== KIND.rail && route.kind[j] !== KIND.rail)) return; // no rails on either
        const d = Math.hypot(P[j * 3] - x, P[j * 3 + 1] - y, P[j * 3 + 2] - z);
        margin[i] = Math.min(margin[i], d - need); margin[j] = Math.min(margin[j], d - need);
        if (!best || d - need < best.distance - best.need) best = { a: i, b: j, distance: d, need };
      });
      if (!best) continue;
      if (best.distance >= best.need) { if (!closest || best.distance < closest.distance) closest = best; continue; }
      // One entry for each place, at its worst
      if (open && i - open.to < 40 && Math.abs(best.b - open.toB) < 80) {
        open.to = i; open.toB = best.b;
        if (best.distance - best.need < open.distance - open.need) Object.assign(open, best);
      } else conflicts.push(open = { ...best, from: i, to: i, toB: best.b });
    }
  }
  const describe = (c) => c && { ...c, names: [elementAt(route, c.a), elementAt(route, c.b)], at: [P[c.a * 3], P[c.a * 3 + 1], P[c.a * 3 + 2]] };
  return { conflicts: conflicts.sort((p, q) => p.distance - p.need - (q.distance - q.need)).map(describe), closest: describe(closest), margin };
}

/** Where the columns stand: { s, x, z, top }. One that would come down through other track moves along, or is left out. */
function placeColumns(route) {
  const P = route.pos, U = route.up, columns = [];
  let moved = 0, dropped = 0;
  for (const leg of route.legs) {
    // Looked up from above, so all in one layer
    const cells = new Map(), size = COLUMN.room;
    for (let i = leg.start; i <= leg.end; i++) {
      if (route.kind[i] !== KIND.rail) continue;
      const k = `${Math.floor(P[i * 3] / size)},${Math.floor(P[i * 3 + 2] / size)}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(i);
    }
    const foot = (i) => {
      if (i < leg.start || i > leg.end || route.kind[i] !== KIND.rail || U[i * 3 + 1] < 0.72 || route.inv[i] > 0.2) return null;
      const down = HEART + 0.95, top = P[i * 3 + 1] - U[i * 3 + 1] * down;
      return top < 6 || top > COLUMN.tallest ? null : { s: i, x: P[i * 3] - U[i * 3] * down, z: P[i * 3 + 2] - U[i * 3 + 2] * down, top };
    };
    const free = (c) => {
      const a = Math.floor(c.x / size), b = Math.floor(c.z / size);
      for (let i = a - 1; i <= a + 1; i++) for (let k = b - 1; k <= b + 1; k++) for (const j of cells.get(`${i},${k}`) || []) {
        if (Math.abs(j - c.s) > 20 && P[j * 3 + 1] < c.top + 3 && Math.hypot(P[j * 3] - c.x, P[j * 3 + 2] - c.z) < COLUMN.room) return false;
      }
      return true;
    };
    for (let i = Math.ceil(leg.start / COLUMN.step) * COLUMN.step; i <= leg.end; i += COLUMN.step) {
      const here = foot(i);
      if (!here) continue;
      if (free(here)) { columns.push(here); continue; }
      const other = [6, -6, 12, -12, 18, -18].map((d) => foot(i + d)).find((c) => c && free(c));
      if (other) { columns.push(other); moved++; } else dropped++;
    }
  }
  return { columns, moved, dropped };
}

export { CLEAR, COLUMN, findConflicts, placeColumns, elementAt };
