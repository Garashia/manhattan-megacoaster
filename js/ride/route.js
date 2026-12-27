// Turns an authored course (course.js) into a smooth ride line. Plain arithmetic, no three.js, so the tests can ride
// the whole course in Node (tests/ride-route.test.mjs).
//
// What makes a camera on rails sickening is not height or speed but rotation the inner ear can't predict: kinks,
// unbanked corners and jerky pitch. So the ride line is that of the *rider's heart*, not of the rails:
// - control points -> centripetal Catmull-Rom -> Gaussian smoothing over ~40 m, so curvature itself changes smoothly;
// - corners bank towards the force the rider would feel;
// - rolls turn around the rider's chest (the rails swing around it), so a roll never throws the eye sideways.
//
// Headings are compass-like on the street grid: 0 = uptown (-z), 90 = east (+x). Lengths in metres.

const G = 9.81;
const DS = 1; // spacing of the baked samples
const HEART = 1.25; // rider's heart above the rails
const CLEAR = 6; // room between ride lines where nothing else is asked for (clearance.js)
const RAD = Math.PI / 180;

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const forwardOf = (yaw) => [Math.sin(yaw * RAD), 0, -Math.cos(yaw * RAD)];
const rightOf = (yaw) => [Math.cos(yaw * RAD), 0, Math.sin(yaw * RAD)];

// Per-sample properties carried along the line from the control points
const BLENDED = ['v', 'roll', 'inv', 'level', 'bank', 'accel']; // interpolated
const STEPPED = ['kind', 'theme', 'build', 'clear']; // hold until the next control point
const KIND = { rail: 0, air: 1, beam: 2, warp: 3 };

/**
 * One continuous piece of track. Pieces are joined by portals, so each may be anywhere in the world.
 * Waypoints and macros append control points; state set with set() applies to the points that follow.
 */
class Leg {
  constructor(name, x, y, z, yaw, state = null) {
    this.name = name;
    this.points = [];
    this.marks = [];
    this.state = { v: 40, roll: 0, inv: 0, level: 0, bank: 1, accel: 0.4, kind: KIND.rail, theme: 0, build: 0, clear: CLEAR, ...state };
    this.heading = yaw;
    this.push(x, y, z);
  }

  set(state) {
    Object.assign(this.state, state);
    return this;
  }

  // `yaw`: the rider's heading where the tangent can't tell it (vertical track, loops, beams); null to follow the track
  push(x, y, z, yaw = null, extra = null) {
    this.points.push({ x, y, z, yaw, heading: this.heading, ...this.state, ...extra });
    return this;
  }

  get last() { return this.points[this.points.length - 1]; }

  to(x, y, z, state = null) {
    if (state) this.set(state);
    const p = this.last;
    if (Math.hypot(x - p.x, z - p.z) > 1) this.heading = Math.atan2(x - p.x, -(z - p.z)) / RAD;
    return this.push(x, y, z);
  }

  // Something happens at the last control point (`ahead` m later): see course.js for the kinds
  mark(type, data = {}, ahead = 0) {
    this.marks.push({ type, point: this.points.length - 1, ahead, ...data });
    return this;
  }

  // Circular arc about (cx, cz), angles in degrees (0 = east, 90 = south), climbing evenly
  arc(cx, cz, r0, a0, a1, y1, { r1 = r0, ease = false, state = null } = {}) {
    if (state) this.set(state);
    const y0 = this.last.y;
    const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 7));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const a = lerp(a0, a1, t) * RAD;
      const r = lerp(r0, r1, t);
      this.push(cx + r * Math.cos(a), lerp(y0, y1, ease ? smooth(t) : t), cz + r * Math.sin(a));
    }
    this.heading = (a1 + (a1 > a0 ? 180 : 0));
    return this;
  }

  // Straight on along the current heading, changing height
  run(length, dy = 0, state = null) {
    if (state) this.set(state);
    const p = this.last, f = forwardOf(this.heading);
    const n = Math.max(1, Math.round(length / 40));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      this.push(p.x + f[0] * length * t, p.y + dy * smooth(t), p.z + f[2] * length * t);
    }
    return this;
  }

  // Teardrop loop (tighter on top, like the real ones, which evens out the force), leaving `shift` m to the side
  loop(radius, shift, { bottom = 1.3, top = 0.8 } = {}) {
    const o = this.last, f = forwardOf(this.heading), r = rightOf(this.heading);
    const n = 96;
    let along = 0, up = 0;
    for (let i = 1; i <= n; i++) {
      const a = ((i - 0.5) / n) * 2 * Math.PI;
      const step = radius * lerp(bottom, top, (1 - Math.cos(a)) / 2) * 2 * Math.PI / n;
      along += Math.cos(a) * step;
      up += Math.sin(a) * step;
      const side = shift * smooth(i / n);
      this.push(o.x + f[0] * along + r[0] * side, o.y + up, o.z + f[2] * along + r[2] * side, this.heading,
        { inv: 1, bank: 0 });
    }
    return this;
  }

  // Corkscrew: the line winds `turns` times around a straight axis, heads always towards the axis
  corkscrew(radius, length, turns, dir = 1) {
    const o = this.last, f = forwardOf(this.heading), r = rightOf(this.heading), roll0 = this.state.roll;
    const n = Math.ceil(length / 4);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const a = lerp(t, smooth(t), 0.55) * turns * 2 * Math.PI;
      const side = Math.sin(a) * radius * dir;
      const up = radius - Math.cos(a) * radius;
      this.push(o.x + f[0] * length * t + r[0] * side, o.y + up, o.z + f[2] * length * t + r[2] * side, this.heading,
        { inv: 1, bank: 0, roll: roll0 - dir * a / RAD });
    }
    this.state.roll = roll0 - dir * turns * 360;
    this.last.roll = this.state.roll;
    return this;
  }

  // Follow the given points while rolling `turns` times in all (heartline roll, on rails or in the air)
  rollThrough(pts, turns, state = null) {
    if (state) this.set(state);
    const roll0 = this.state.roll;
    const lens = [0];
    let prev = this.last;
    for (const [x, y, z] of pts) {
      lens.push(lens.at(-1) + Math.hypot(x - prev.x, y - prev.y, z - prev.z));
      prev = { x, y, z };
    }
    let a = this.last;
    pts.forEach(([x, y, z], i) => {
      const n = Math.max(1, Math.ceil((lens[i + 1] - lens[i]) / 12));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const s = smooth(lerp(lens[i], lens[i + 1], t) / lens.at(-1));
        this.push(lerp(a.x, x, t), lerp(a.y, y, t), lerp(a.z, z, t), null, { roll: roll0 + s * turns * 360, inv: 1 });
      }
      a = { x, y, z };
    });
    this.state.roll = roll0 + turns * 360;
    const p = this.points.at(-1), q = this.points.at(-1 - 1);
    if (Math.hypot(p.x - q.x, p.z - q.z) > 1) this.heading = Math.atan2(p.x - q.x, -(p.z - q.z)) / RAD;
    return this;
  }

  // Turn in the vertical plane of the current heading from pitch a0 to a1 degrees (90 = straight up) at a radius,
  // leaving that plane by `shift` m to the right on the way
  pitch(radius, a0, a1, { shift = 0 } = {}) {
    const f = forwardOf(this.heading), r = rightOf(this.heading), o = this.last;
    const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 5));
    let x = o.x, y = o.y, z = o.z;
    const step = radius * Math.abs(a1 - a0) * RAD / n;
    for (let i = 0; i < n; i++) {
      const a = lerp(a0, a1, (i + 0.5) / n) * RAD;
      x += f[0] * Math.cos(a) * step; z += f[2] * Math.cos(a) * step; y += Math.sin(a) * step;
      const side = shift * smooth((i + 1) / n);
      this.push(x + r[0] * side, y, z + r[2] * side, this.heading, { bank: 0 });
    }
    return this;
  }

  // Straight up or down
  vertical(y, state = null) {
    if (state) this.set(state);
    const p = this.last, n = Math.max(1, Math.round(Math.abs(y - p.y) / 30));
    for (let i = 1; i <= n; i++) this.push(p.x, lerp(p.y, y, i / n), p.z, this.heading, { bank: 0 });
    return this;
  }
}

// Centripetal Catmull-Rom (no overshoot between unevenly spaced points)
function catmull(p0, p1, p2, p3, u) {
  const d = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)));
  const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const t = lerp(t1, t2, u);
  const out = [0, 0, 0];
  ['x', 'y', 'z'].forEach((k, i) => {
    const a1 = lerp(p0[k], p1[k], t / t1), a2 = lerp(p1[k], p2[k], (t - t1) / (t2 - t1)), a3 = lerp(p2[k], p3[k], (t - t2) / (t3 - t2));
    out[i] = lerp(lerp(a1, a2, t / t2), lerp(a2, a3, (t - t1) / (t3 - t1)), (t - t1) / (t2 - t1));
  });
  return out;
}

const mirror = (a, b) => ({ x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z });

// Gaussian smoothing of a sampled track (`dims` interleaved), keeping both ends and their direction in place
function blur(src, dims, sigma) {
  const n = src.length / dims, w = Math.ceil(sigma * 3), kernel = [];
  let sum = 0;
  for (let i = -w; i <= w; i++) { const g = Math.exp(-0.5 * (i / sigma) ** 2); kernel.push(g); sum += g; }
  const out = new Float64Array(src.length);
  for (let i = 0; i < n; i++) {
    for (let d = 0; d < dims; d++) {
      let acc = 0;
      for (let k = -w; k <= w; k++) {
        const j = i + k;
        const v = j < 0 ? 2 * src[d] - src[Math.min(n - 1, -j) * dims + d]
          : j >= n ? 2 * src[(n - 1) * dims + d] - src[Math.max(0, 2 * (n - 1) - j) * dims + d] : src[j * dims + d];
        acc += v * kernel[k + w];
      }
      out[i * dims + d] = acc / sum;
    }
  }
  return out;
}

// Samples at even spacing along the arc: returns [positions, source parameter of each sample]
function resample(pos, param, ds) {
  const n = pos.length / 3, cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pos[i * 3] - pos[i * 3 - 3], pos[i * 3 + 1] - pos[i * 3 - 2], pos[i * 3 + 2] - pos[i * 3 - 1]);
  const m = Math.floor(cum[n - 1] / ds) + 1;
  const out = new Float64Array(m * 3), par = new Float64Array(m);
  for (let i = 0, j = 0; i < m; i++) {
    while (j < n - 2 && cum[j + 1] < i * ds) j++;
    const t = clamp((i * ds - cum[j]) / (cum[j + 1] - cum[j] || 1), 0, 1);
    for (let d = 0; d < 3; d++) out[i * 3 + d] = lerp(pos[j * 3 + d], pos[j * 3 + 3 + d], t);
    par[i] = lerp(param[j], param[j + 1], t);
  }
  return [out, par];
}

function bakeLeg(leg, { sigma = 11 } = {}) {
  const P = leg.points, raw = [], rawParam = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p1 = P[i], p2 = P[i + 1];
    const p0 = P[i - 1] || mirror(p1, p2), p3 = P[i + 2] || mirror(p2, p1);
    const n = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z) / DS));
    for (let k = 0; k < n; k++) { raw.push(...catmull(p0, p1, p2, p3, k / n)); rawParam.push(i + k / n); }
  }
  raw.push(P.at(-1).x, P.at(-1).y, P.at(-1).z);
  rawParam.push(P.length - 1);
  let [pos, par] = resample(Float64Array.from(raw), rawParam, DS);
  pos = blur(pos, 3, sigma / DS);
  [pos, par] = resample(pos, par, DS);
  const n = par.length;
  const at = (i) => { i = clamp(i, 0, n - 1); return [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]; };

  const attr = {};
  for (const k of BLENDED) attr[k] = new Float64Array(n);
  for (const k of STEPPED) attr[k] = new (k === 'clear' ? Float32Array : Uint8Array)(n);
  const tan = new Float64Array(n * 3), up = new Float64Array(n * 3), fwd = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = at(i - 1), b = at(i + 1);
    tan.set(norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), i * 3);
    const j = Math.min(P.length - 2, Math.floor(par[i])), t = par[i] - j, p = P[j], q = P[j + 1];
    for (const k of BLENDED) attr[k][i] = lerp(p[k], q[k], t);
    for (const k of STEPPED) attr[k][i] = q[k];
  }

  // The speed a rider actually has: drives and brakes pull towards the course's speed while gravity does its part
  const speed = new Float64Array(n);
  let v = Math.max(2, attr.v[0]);
  for (let i = 0; i < n; i++) {
    speed[i] = v;
    const pull = (attr.v[i] - v) * attr.accel[i];
    const fall = attr.kind[i] === KIND.rail ? -G * 0.8 * tan[i * 3 + 1] : 0;
    v = Math.sqrt(Math.max(9, v * v + 2 * (pull + fall) * DS));
  }

  // Lean into corners, eased in and out over about a second whatever the speed
  const lean = new Float64Array(n);
  const headingAt = (i) => {
    const j = Math.min(P.length - 2, Math.floor(par[i])), t = par[i] - j, p = P[j], q = P[j + 1];
    return p.yaw !== null && q.yaw !== null ? lerp(p.yaw, q.yaw, t) : null;
  };
  const rightAt = (i, yaw) => {
    const T = [tan[i * 3], tan[i * 3 + 1], tan[i * 3 + 2]];
    const R = yaw === null ? norm([-T[2], 0, T[0]]) : rightOf(yaw);
    const d = dot(R, T);
    return norm([R[0] - T[0] * d, R[1] - T[1] * d, R[2] - T[2] * d]);
  };
  for (let i = 0; i < n; i++) {
    const R = rightAt(i, headingAt(i));
    const a = Math.max(0, i - 6), b = Math.min(n - 1, i + 6);
    const bend = [0, 1, 2].map((c) => (tan[b * 3 + c] - tan[a * 3 + c]) / ((b - a) * DS));
    lean[i] = clamp(Math.atan(speed[i] ** 2 * dot(bend, R) / G * 0.7), -62 * RAD, 62 * RAD) * attr.bank[i];
  }
  const leanS = blur(lean, 1, 30 / DS);

  // Frames
  for (let i = 0; i < n; i++) {
    const T = [tan[i * 3], tan[i * 3 + 1], tan[i * 3 + 2]];
    const yaw = headingAt(i), R = rightAt(i, yaw), U = cross(R, T);
    const roll = leanS[i] + attr.roll[i] * RAD, c = Math.cos(roll), s = Math.sin(roll);
    let F = T, W = [U[0] * c + R[0] * s, U[1] * c + R[1] * s, U[2] * c + R[2] * s];
    if (attr.level[i] > 0) { // carried level, whichever way it moves
      const L = forwardOf(yaw ?? P[Math.min(P.length - 1, Math.ceil(par[i]))].heading), k = smooth(attr.level[i]);
      F = norm([0, 1, 2].map((x) => lerp(T[x], L[x], k)));
      W = norm([0, 1, 2].map((x) => lerp(W[x], x === 1 ? 1 : 0, k)));
    }
    fwd.set(F, i * 3);
    up.set(W, i * 3);
  }
  const upS = blur(up, 3, 10 / DS), fwdS = blur(fwd, 3, 6 / DS), inv = blur(attr.inv, 1, 14 / DS);
  for (let i = 0; i < n; i++) {
    const F = norm([fwdS[i * 3], fwdS[i * 3 + 1], fwdS[i * 3 + 2]]);
    let U = [upS[i * 3], upS[i * 3 + 1], upS[i * 3 + 2]];
    const d = dot(U, F);
    U = norm([U[0] - F[0] * d, U[1] - F[1] * d, U[2] - F[2] * d]);
    fwd.set(F, i * 3);
    up.set(U, i * 3);
  }

  const sOfPoint = new Float64Array(P.length).fill((n - 1) * DS);
  for (let i = 0, j = 0; i < n; i++) while (j < P.length && par[i] >= j) sOfPoint[j++] = i * DS;
  return { n, pos, tan, fwd, up, speed, inv, kind: attr.kind, theme: attr.theme, build: attr.build, clear: attr.clear,
    marks: leg.marks.map(({ point, ahead, ...m }) => ({ ...m, s: clamp(sOfPoint[point] + ahead, 0, (n - 1) * DS) })) };
}

/** The baked ride: legs end to end in one distance `s`, with constant-time sampling. */
class Route {
  constructor(legs, options = {}) {
    const baked = legs.map((l) => bakeLeg(l, options));
    const total = baked.reduce((a, b) => a + b.n, 0);
    this.count = total;
    this.length = total - 1;
    this.pos = new Float32Array(total * 3);
    this.fwd = new Float32Array(total * 3);
    this.up = new Float32Array(total * 3);
    this.speed = new Float32Array(total);
    this.inv = new Float32Array(total);
    this.time = new Float32Array(total);
    this.kind = new Uint8Array(total);
    this.theme = new Uint8Array(total);
    this.build = new Uint8Array(total);
    this.clear = new Float32Array(total);
    this.legs = [];
    this.marks = [];
    let o = 0, clock = 0;
    baked.forEach((b, k) => {
      this.pos.set(b.pos, o * 3);
      this.fwd.set(b.fwd, o * 3);
      this.up.set(b.up, o * 3);
      for (const key of ['speed', 'inv', 'kind', 'theme', 'build', 'clear']) this[key].set(b[key], o);
      for (let i = 0; i < b.n; i++) { this.time[o + i] = clock; clock += DS / b.speed[i]; }
      this.legs.push({ name: legs[k].name, start: o, end: o + b.n - 1 });
      for (const m of b.marks) this.marks.push({ ...m, s: m.s + o });
      o += b.n;
    });
    this.duration = clock;
    this.marks.sort((a, b) => a.s - b.s);
  }

  legAt(s) {
    for (const l of this.legs) if (s <= l.end + 0.999) return l;
    return this.legs.at(-1);
  }

  // Index & fraction of s inside its own leg (never across a portal)
  locate(s, leg = this.legAt(s)) {
    const x = clamp(s, leg.start, leg.end), i = Math.min(leg.end - 1, Math.floor(x));
    return [Math.max(leg.start, i), x - i];
  }

  vec(array, s, out, leg) {
    const [i, t] = this.locate(s, leg);
    const a = i * 3;
    out.x = lerp(array[a], array[a + 3], t);
    out.y = lerp(array[a + 1], array[a + 4], t);
    out.z = lerp(array[a + 2], array[a + 5], t);
    return out;
  }

  value(array, s, leg) {
    const [i, t] = this.locate(s, leg);
    return lerp(array[i], array[i + 1], t);
  }

  // Cubic through the neighbouring samples: no visible facets even in slow motion
  position(s, out, leg = this.legAt(s)) {
    const [i, t] = this.locate(s, leg);
    const i0 = Math.max(leg.start, i - 1), i3 = Math.min(leg.end, i + 2), P = this.pos;
    const t2 = t * t, t3 = t2 * t;
    const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
    out.x = P[i0 * 3] * w0 + P[i * 3] * w1 + P[i * 3 + 3] * w2 + P[i3 * 3] * w3;
    out.y = P[i0 * 3 + 1] * w0 + P[i * 3 + 1] * w1 + P[i * 3 + 4] * w2 + P[i3 * 3 + 1] * w3;
    out.z = P[i0 * 3 + 2] * w0 + P[i * 3 + 2] * w1 + P[i * 3 + 5] * w2 + P[i3 * 3 + 2] * w3;
    return out;
  }

  sAtTime(t) {
    let a = 0, b = this.count - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (this.time[m] <= t) a = m; else b = m; }
    return a + clamp((t - this.time[a]) / (this.time[b] - this.time[a] || 1), 0, 1);
  }
}

export { Leg, Route, KIND, HEART, CLEAR, DS, clamp, lerp, smooth };
