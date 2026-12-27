// The course, ridden without a renderer: is it smooth, is there anything in the way, does everything happen in order?
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.fetch = async (url) => ({ ok: true, arrayBuffer: async () => { const b = readFileSync(new URL(url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } });
const { REAL_BUILDINGS } = await import('../js/building-geodata.js');
const { polygonContains } = await import('../js/building-collision.js');
const { distToSegment } = await import('../js/polygon.js');
const { buildCourse, TUNING, LAKE } = await import('../js/ride/course.js');
const { findConflicts, placeColumns, COLUMN } = await import('../js/ride/clearance.js');
const { KIND } = await import('../js/ride/route.js');

const route = buildCourse();
const at = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const DEG = 180 / Math.PI;
const EMPIRE = { x: -82, z: 686, halfX: 33, halfZ: 24 }; // the tower as js/landmarks.js builds it

test('the ride is finite, and as long as the README says', () => {
  for (const a of [route.pos, route.fwd, route.up, route.speed, route.time]) for (const v of a) assert.ok(Number.isFinite(v));
  assert.ok(route.length > 20000 && route.length < 26000, `${route.length} m`);
  assert.ok(route.duration > 240 && route.duration < 330, `${route.duration} s`);
  assert.deepEqual(route.legs.map((l) => l.name), ['sunset', 'wormhole', 'midnight']);
});

test('the track is continuous and the rider\'s frame stays square', () => {
  for (const leg of route.legs) for (let i = leg.start; i < leg.end; i++) {
    const a = at(route.pos, i), b = at(route.pos, i + 1), gap = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    assert.ok(gap > 0.8 && gap < 1.2, `step of ${gap.toFixed(2)} m at ${i}`);
    const f = at(route.fwd, i), u = at(route.up, i);
    assert.ok(Math.abs(dot(f, u)) < 0.05, `frame at ${i}`);
    assert.ok(Math.abs(Math.hypot(...f) - 1) < 0.02 && Math.abs(Math.hypot(...u) - 1) < 0.02);
    assert.ok(route.time[i + 1] > route.time[i]);
  }
});

// What makes people sick is rotation, above all jerky rotation about several axes at once
test('no element turns the rider faster than a real coaster does', () => {
  let sum = 0, seconds = 0, worst = 0, where = 0;
  for (const leg of route.legs) for (let i = leg.start + 2; i < leg.end - 2; i++) {
    const f = at(route.fwd, i - 2), u = at(route.up, i - 2), r = cross(f, u), g = at(route.fwd, i + 2), w = at(route.up, i + 2);
    const dt = 4 / route.speed[i];
    const rate = Math.hypot(dot(g, u), dot(g, r), dot(w, r)) / dt * DEG;
    if (rate > worst) { worst = rate; where = i; }
    sum += rate * rate * dt; seconds += dt;
  }
  assert.ok(worst < 190, `${worst.toFixed(0)} deg/s at ${where} m`);
  assert.ok(Math.sqrt(sum / seconds) < 45, `${Math.sqrt(sum / seconds).toFixed(1)} deg/s RMS`);
});

test('speed never jumps', () => {
  for (const leg of route.legs) for (let i = leg.start; i < leg.end; i++) {
    const a = (route.speed[i + 1] ** 2 - route.speed[i] ** 2) / 2;
    assert.ok(Math.abs(a) < 75, `${a.toFixed(0)} m/s2 at ${i} m`);
    assert.ok(route.speed[i] > 0.5);
  }
});

test('nothing surveyed stands in the way', () => {
  const SIZE = 60, cells = new Map();
  for (const b of REAL_BUILDINGS) {
    for (let x = Math.floor((b.minX - 15) / SIZE); x <= (b.maxX + 15) / SIZE; x++) for (let z = Math.floor((b.minZ - 15) / SIZE); z <= (b.maxZ + 15) / SIZE; z++) {
      const k = `${x},${z}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(b);
    }
  }
  const hits = [];
  for (let i = 0; i < route.count; i += 2) {
    const [x, y, z] = at(route.pos, i);
    if (y > 500) continue;
    // The survey gives the Empire State Building's roof height to the outline of its five-storey base; the tower stands
    // well back from that
    if (y > 30 && Math.hypot(x - EMPIRE.x, z - EMPIRE.z) < 110) {
      if (Math.abs(x - EMPIRE.x) < EMPIRE.halfX + 4 && Math.abs(z - EMPIRE.z) < EMPIRE.halfZ + 4) hits.push(`${i} m: Empire State Building`);
      continue;
    }
    for (const b of cells.get(`${Math.floor(x / SIZE)},${Math.floor(z / SIZE)}`) || []) {
      if (y > b.height + 4) continue;
      for (const p of b.polygons) {
        let d = 1e9;
        const ring = p.outer;
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) d = Math.min(d, distToSegment(x, z, ring[j].x, ring[j].z, ring[k].x, ring[k].z));
        if (polygonContains(p, x, z) || d < 3) hits.push(`${i} m (${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)}): ${b.height.toFixed(0)} m building, ${d.toFixed(1)} m`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

const list = (conflicts) => conflicts.map((c) => `${c.names.join(' x ')}: ${c.distance.toFixed(1)} m apart, ${c.need} m needed (${c.a} m and ${c.b} m, at ${c.at.map(Math.round)})`);

test('track never runs through track', () => {
  assert.deepEqual(list(findConflicts(route).conflicts), []);
});

test('the check for that finds what it should', () => {
  // The two places where the course once did run through itself
  const loops = findConflicts(buildCourse({ tune: { loopGap: 30 } })).conflicts;
  assert.ok(loops.length && loops.every((c) => c.names.join() === 'TWIN GIANT LOOPS,TWIN GIANT LOOPS'), list(loops).join('\n'));
  const dive = findConflicts(buildCourse({ tune: { diveOffset: 0 } })).conflicts;
  assert.ok(dive.length && dive.every((c) => c.names.join() === 'LAKE SKIMMER,VORTEX DIVE'), list(dive).join('\n'));
  // Asking for half a metre more than the tightest pass has is a conflict too: `clear` keeps its decimals
  const tightest = findConflicts(route).closest.distance;
  assert.ok(findConflicts(buildCourse({ tune: { clear: tightest + 0.4 } })).conflicts.length > 0);
  assert.equal(findConflicts(buildCourse({ tune: { clear: tightest - 0.4 } })).conflicts.length, 0);
});

test('no column comes down through other track', () => {
  const { columns } = placeColumns(route);
  assert.ok(columns.length > 100, `${columns.length} columns`);
  for (const c of columns) {
    const leg = route.legAt(c.s);
    for (let i = leg.start; i <= leg.end; i++) {
      if (route.kind[i] !== KIND.rail || Math.abs(i - c.s) <= 20 || route.pos[i * 3 + 1] >= c.top + 3) continue;
      const d = Math.hypot(route.pos[i * 3] - c.x, route.pos[i * 3 + 2] - c.z);
      assert.ok(d >= COLUMN.room, `column at ${c.s} m, ${d.toFixed(1)} m from the track at ${i} m`);
    }
  }
});

test('the builders\' dials start within their range, and riders never load them', () => {
  for (const [key, [value, least, most, step]] of Object.entries(TUNING)) assert.ok(value >= least && value <= most && step > 0, key);
  assert.doesNotMatch(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /dev\.js|[?]dev/);
  assert.doesNotMatch(readFileSync(new URL('../js/coaster.js', import.meta.url), 'utf8'), /^import .*dev\.js/m);
});

test('marks are in order, inside their leg, and the show has its landmarks', () => {
  const { marks } = route;
  for (let i = 1; i < marks.length; i++) assert.ok(marks[i].s >= marks[i - 1].s);
  assert.ok(marks[0].s >= 0 && marks.at(-1).s <= route.length);
  const count = (type) => marks.filter((m) => m.type === type).length;
  for (const type of ['title', 'gate', 'crystal', 'pulse', 'shot', 'slow', 'splash', 'boom', 'launch', 'air', 'beam', 'portal', 'fireworks', 'tide', 'music', 'finish']) assert.ok(count(type) > 0, type);
  assert.equal(count('crystal'), 3);
  assert.equal(count('finish'), 1);
  // `air` marks begin where the rails end
  for (const m of marks.filter((m) => m.type === 'air')) assert.equal(route.kind[Math.round(m.s) + 5], KIND.air);
  // Camera shots don't overlap: the picture would jump between them
  const shots = marks.filter((m) => m.type === 'shot');
  for (let i = 1; i < shots.length; i++) assert.ok(shots[i].s >= shots[i - 1].s + shots[i - 1].len, `shot at ${shots[i].s}`);
});

test('the dive ends in the middle of the lake', () => {
  const end = route.legs[0].end, [x, y, z] = at(route.pos, end);
  assert.ok(Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.radius * 0.5, `${x.toFixed(0)}, ${z.toFixed(0)}`);
  assert.ok(y < LAKE.y, `${y.toFixed(1)} m`);
});
