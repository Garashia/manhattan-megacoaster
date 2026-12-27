import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, mix, sin, abs, smoothstep, fract, floor, exp, length, normalize, pow, max, varying, step, cameraPosition, positionGeometry, normalLocal } from 'three/tsl';
import { ride, attr, glowMaterial, instanced, noise2, fbm3, ridge, hash2, hash1, glow4 } from './shading.js';

// The Hudson parts for the train: two walls of water rise ahead of it and fall shut behind, with the river bed between
// them and the river's inhabitants looking out. (The harbour's own water plane is left alone: bed and walls cover it.)

const WATER = -2.2, HALF = 15, HEIGHT = 21, REACH = 34; // level, half width of the lane at its foot, wall, outer slope (m)

// Spindle body, forked tail, and the big breast fins it sails on. z forwards; aPart: 1 on the fins
function flyingFish() {
  const position = [], normal = [], part = [], index = [], RINGS = 9, SIDES = 8;
  for (let i = 0; i <= RINGS; i++) {
    const v = i / RINGS, r = 0.15 * Math.pow(Math.sin(Math.PI * Math.min(1, v * 0.93 + 0.05)), 0.75) + 0.01;
    for (let k = 0; k <= SIDES; k++) {
      const a = k / SIDES * 2 * Math.PI;
      position.push(Math.cos(a) * r * 0.8, Math.sin(a) * r, 0.85 - v * 1.55); normal.push(Math.cos(a), Math.sin(a), 0); part.push(0);
    }
  }
  for (let i = 0; i < RINGS; i++) for (let k = 0; k < SIDES; k++) { const a = i * (SIDES + 1) + k, b = a + SIDES + 1; index.push(a, b, a + 1, b, b + 1, a + 1); }
  const leaf = (points, n, fin) => { const o = position.length / 3; for (const p of points) { position.push(...p); normal.push(...n); part.push(fin); } for (let i = 1; i < points.length - 1; i++) index.push(o, o + i, o + i + 1); };
  for (const x of [-1, 1]) {
    leaf([[x * 0.1, 0.03, 0.42], [x * 0.75, 0.12, 0.34], [x * 1.28, 0.2, 0.05], [x * 0.95, 0.15, -0.2], [x * 0.45, 0.07, -0.24], [x * 0.1, 0.03, -0.1]], [0, 1, 0], 1);
    leaf([[x * 0.06, -0.02, -0.28], [x * 0.42, 0.02, -0.42], [x * 0.3, 0.02, -0.6], [x * 0.05, -0.02, -0.5]], [0, 1, 0], 1);
  }
  leaf([[0, 0, -0.62], [0, 0.32, -1.05], [0, 0.03, -0.82], [0, -0.46, -1.12]], [1, 0, 0], 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(index);
  return g;
}

function createTide(scene, route) {
  const mark = route.marks.find((m) => m.type === 'tide');
  const leg = route.legAt(mark.s), start = mark.s, end = mark.s + mark.len;
  const STEP = 3, ACROSS = 22;
  const c = new THREE.Vector3(), f = new THREE.Vector3();
  const strip = (columns, sides) => {
    const position = [], frame = [], index = [];
    for (const side of sides) {
      const first = position.length / 3;
      let rows = 0;
      for (let s = start; s <= end; s += STEP, rows++) {
        route.position(s, c, leg); route.vec(route.fwd, s, f, leg); f.y = 0; f.normalize();
        for (let k = 0; k <= columns; k++) { position.push(c.x, k / columns, c.z); frame.push(-f.z, f.x, s, side); }
      }
      for (let i = 0; i < rows - 1; i++) for (let k = 0; k < columns; k++) { const a = first + i * (columns + 1) + k, b = a + columns + 1; index.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('aFrame', new THREE.Float32BufferAttribute(frame, 4)); // right (x, z), distance along the course, side
    g.setIndex(index);
    return g;
  };
  const at = attr('position', 'vec3'), frame = attr('aFrame', 'vec4');
  const along = frame.z, u = at.y, side = frame.w;
  const ahead = along.sub(ride.s);
  // How far the water has parted here: opens well ahead of the train, closes behind it, and never at the ends
  const open = smoothstep(260, 70, ahead).mul(smoothstep(-95, -25, ahead)).mul(smoothstep(start, start + 70, along)).mul(smoothstep(end, end - 70, along)).toVar();

  // The wall in cross-section: [distance from the track, height] from the calm river (u = 0) over the crest to the foot
  const profile = Fn(([v, k, s, sd]) => {
    const rise = smoothstep(0, 0.52, v), fall = smoothstep(0.55, 1, v);
    const surge = noise2(vec2(s.mul(0.035).add(sd.mul(40)), ride.clock.mul(0.7))).mul(0.45).add(0.75);
    const h = rise.mul(rise).mul(float(1).sub(fall)).mul(HEIGHT).mul(surge).mul(k);
    const curl = sin(fall.mul(3.1416)).mul(-2.6).add(smoothstep(0.35, 0.6, v).mul(-1.2)).mul(k); // leans in over the lane
    const ripple = noise2(vec2(s.mul(0.22).sub(ride.clock.mul(2)), v.mul(9).add(ride.clock.mul(1.4)))).sub(0.5).mul(1.5).mul(k);
    const out = mix(float(HALF + REACH), float(HALF + 5), smoothstep(0, 0.55, v)).sub(fall.mul(5)).add(curl).add(ripple);
    return vec2(out, h);
  });
  const wall = glowMaterial({ additive: false, side: THREE.DoubleSide });
  wall.positionNode = Fn(() => {
    const p = profile(u, open, along, side).toVar();
    const d = p.x.mul(side);
    return vec3(at.x.add(frame.x.mul(d)), p.y.add(WATER - 0.35).add(open.mul(0.4)), at.z.add(frame.y.mul(d)));
  })();
  const vS = varying(along), vU = varying(u), vOpen = varying(open), vSide = varying(side);
  const vWorld = varying(Fn(() => { const p = profile(u, open, along, side).toVar(); return vec3(at.x.add(frame.x.mul(p.x).mul(side)), p.y.add(WATER), at.z.add(frame.y.mul(p.x).mul(side))); })());
  const vNormal = varying(Fn(() => {
    const e = 0.02, a = profile(u.sub(e), open, along, side).toVar(), b = profile(u.add(e), open, along, side).toVar();
    const t = b.sub(a).toVar(); // turned a quarter, out of the water
    const n = vec2(t.y, t.x.negate()).mul(-1);
    return vec3(frame.x.mul(n.x).mul(side), n.y, frame.y.mul(n.x).mul(side));
  })());
  wall.colorNode = Fn(() => {
    const t = ride.clock, y = vWorld.y.sub(WATER).toVar();
    const toEye = cameraPosition.sub(vWorld).toVar(), view = normalize(toEye);
    const q = vec2(vS.mul(0.16), y.mul(0.34)).toVar();
    const flow = fbm3(vec3(q.x.mul(1.6), q.y.add(t.mul(1.1)), t.mul(0.35).add(vSide.mul(9)))).toVar();
    const n = normalize(normalize(vNormal).add(vec3(flow.sub(0.5).mul(1.1), noise2(q.mul(5).add(t)).sub(0.5).mul(0.6), flow.sub(0.5).mul(-0.9)))).toVar();
    const fres = pow(float(1).sub(abs(n.dot(view)).min(1)), 3).toVar();
    // Lit from inside, clearer towards the top; nets of light sink through it
    const high = smoothstep(0, HEIGHT, y).toVar();
    const body = mix(vec3(0.004, 0.022, 0.04), vec3(0.015, 0.17, 0.2), high).toVar();
    const net = ridge(noise2(q.mul(2.3).add(vec2(flow.mul(1.8), t.mul(0.6)))), 7).add(ridge(noise2(q.mul(4.1).add(vec2(t.mul(-0.4), flow.mul(2)))), 9).mul(0.6));
    const c = body.add(vec3(0.05, 0.5, 0.55).mul(net).mul(high.mul(0.4).add(0.12))).toVar();
    // The sky in it: aurora, and the gold of the fireworks
    c.addAssign(mix(vec3(0.05, 0.4, 0.32), vec3(0.65, 0.32, 0.12), noise2(vec2(vS.mul(0.03), t.mul(0.5)))).mul(fres).mul(0.55));
    // Fish: one to a cell, all swimming the train's way, some of them glowing
    const far = length(toEye).toVar();
    const cell = vec2(vS.sub(t.mul(13)).div(7), y.div(3.1)).toVar(), id = floor(cell).toVar();
    const h = hash2(id.add(vSide.mul(17).add(60))).toVar();
    const fp = fract(cell).sub(0.5).mul(vec2(7, 3.1)).sub(vec2(h.sub(0.5).mul(2), hash1(h.mul(77)).sub(0.5))).toVar();
    fp.y.addAssign(sin(fp.x.mul(2.2).add(t.mul(9)).add(h.mul(30))).mul(0.09));
    const size = h.mul(0.8).add(0.55);
    const shape = length(fp.div(size).mul(vec2(0.85, 2.6))).toVar();
    const tail = smoothstep(0.1, 0, abs(fp.y).sub(fp.x.negate().sub(size.mul(0.95)).mul(0.6))).mul(step(fp.x, size.mul(-0.95))).mul(step(size.mul(-1.7), fp.x));
    const fish = smoothstep(1, 0.8, shape).max(tail).mul(step(0.74, h)).mul(smoothstep(1.5, 4, y)).mul(smoothstep(HEIGHT - 3, HEIGHT - 8, y)).toVar();
    c.assign(mix(c, mix(vec3(0.9, 0.42, 0.08), vec3(0.15, 0.95, 0.85), step(0.87, h)).mul(shape.mul(0.5).oneMinus().max(0.25)), fish.mul(0.8)));
    // A school of horse mackerel (aji), hundreds strong: silver sides that flash as they all turn at once, a gold line
    // down the flank
    const swim = vS.sub(t.mul(8.5)).toVar();
    const crowd = smoothstep(0.5, 0.6, noise2(vec2(swim.mul(0.034).add(vSide.mul(7)), y.mul(0.11).add(3)))).mul(smoothstep(2.2, 4, y)).mul(smoothstep(HEIGHT - 2, HEIGHT - 6, y)).toVar();
    const row = floor(y.div(0.95)).toVar();
    const ac = vec2(swim.div(2.1).add(hash1(row.add(vSide.mul(31).add(90)))), y.div(0.95)).toVar(), ah = hash2(floor(ac).add(200)).toVar();
    const ap = fract(ac).sub(0.5).mul(vec2(2.1, 0.95)).add(vec2(ah.sub(0.5).mul(0.5), sin(t.mul(2.3).add(ah.mul(40))).mul(0.12))).toVar();
    ap.y.addAssign(sin(ap.x.mul(3.4).add(t.mul(15)).add(ah.mul(50))).mul(0.045));
    const taper = float(0.21).mul(smoothstep(-0.78, 0.1, ap.x)).mul(smoothstep(0.82, 0.35, ap.x)).add(0.016).toVar();
    const aBody = smoothstep(0.05, -0.02, abs(ap.y).sub(taper)).mul(step(abs(ap.x), 0.8));
    const aTail = smoothstep(0.03, -0.03, abs(abs(ap.y).sub(ap.x.add(0.68).mul(-0.75))).sub(0.05)).mul(step(ap.x, -0.68)).mul(step(-0.98, ap.x));
    const turn = pow(sin(swim.mul(0.17).add(y.mul(0.4)).add(t.mul(2.6))).mul(0.5).add(0.5), 5);
    const flank = mix(vec3(0.5, 0.66, 0.72), vec3(0.03, 0.17, 0.24), smoothstep(-0.05, 0.13, ap.y)).mul(turn.mul(1.5).add(0.5)).toVar();
    flank.addAssign(vec3(0.85, 0.62, 0.1).mul(smoothstep(0.035, 0.01, abs(ap.y.sub(0.03)))).mul(0.7));
    flank.mulAssign(smoothstep(0.03, 0.055, length(ap.sub(vec2(0.6, 0.035)))));
    c.assign(mix(c, flank, aBody.max(aTail).mul(crowd).mul(step(0.12, ah)).mul(smoothstep(190, 110, far)).mul(0.92)));
    c.addAssign(vec3(0.16, 0.26, 0.3).mul(crowd).mul(turn).mul(smoothstep(110, 190, far)).mul(0.6)); // from afar: only the shimmer
    // Foam: the torn crest, sheets running down the face, the churn at the foot
    const crest = smoothstep(0.13, 0.02, abs(vU.sub(0.53)).sub(flow.sub(0.45).mul(0.16)));
    const sheets = smoothstep(0.6, 0.85, noise2(vec2(vS.mul(0.9), y.mul(0.12).add(t.mul(1.7))))).mul(smoothstep(0.25, 0.9, high)).mul(0.4);
    const churn = smoothstep(3.4, 0, y.sub(flow.mul(2.4))).mul(step(0.6, vU));
    c.addAssign(vec3(0.62, 0.82, 0.88).mul(crest.add(sheets).add(churn.mul(0.8)).mul(vOpen).mul(flow.mul(0.6).add(0.35))).mul(0.62));
    // The outer slope and the ends run out into the dark river
    const calm = smoothstep(0.03, 0.42, vU).mul(smoothstep(0.05, 0.55, vOpen));
    return glow4(mix(vec3(0.006, 0.008, 0.011), c, calm).mul(exp(far.mul(-0.0011))));
  })();

  // The river bed, wet and lit by what is left of the light in the walls
  const bed = glowMaterial({ additive: false, side: THREE.DoubleSide });
  const across = u.sub(0.5).mul(2), vAcross = varying(across);
  bed.positionNode = Fn(() => {
    const d = across.mul(HALF + 3).mul(open.mul(0.96).add(0.04));
    return vec3(at.x.add(frame.x.mul(d)), float(WATER - 0.6).add(open.mul(0.95)).add(noise2(vec2(along.mul(0.12), across.mul(3))).mul(0.5).mul(open)), at.z.add(frame.y.mul(d)));
  })();
  bed.colorNode = Fn(() => {
    const t = ride.clock, q = vec2(vS.mul(0.2), vAcross.mul(4)).toVar();
    const dunes = sin(vS.mul(1.7).add(noise2(q.mul(1.3)).mul(7))).mul(0.5).add(0.5);
    const net = ridge(noise2(q.mul(2.2).add(vec2(t.mul(0.5), sin(t.mul(0.7)).mul(0.3)))), 8);
    const puddle = smoothstep(0.55, 0.7, noise2(q.mul(0.9).add(31)));
    const sand = mix(vec3(0.05, 0.043, 0.032), vec3(0.1, 0.085, 0.06), dunes).mul(noise2(q.mul(17)).mul(0.5).add(0.6));
    const c = mix(sand, vec3(0.012, 0.07, 0.085), puddle).add(vec3(0.05, 0.42, 0.42).mul(net).mul(0.34)).add(vec3(0.3, 0.42, 0.45).mul(smoothstep(0.72, 1, abs(vAcross))).mul(0.4));
    return glow4(c.mul(max(vOpen, 0.15)));
  })();

  // Flying fish: streams of them from wall to wall, an arch over the track every few train lengths
  const arches = [], PER_ARCH = 16;
  for (let s = start + 100, k = 0; s < end - 90; s += 26, k++) for (let i = 0; i < PER_ARCH; i++) arches.push(s + Math.sin(i * 7.3 + k) * 1.6, (i + 0.5 * (k % 2)) / PER_ARCH, k % 2 ? 1 : -1, Math.abs(Math.sin(i * 12.9 + k * 4.1)));
  const count = arches.length / 4, base = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    route.position(arches[i * 4], c, leg); route.vec(route.fwd, arches[i * 4], f, leg); f.y = 0; f.normalize();
    base.set([c.x, c.z, -f.z, f.x], i * 4);
  }
  const iBase = attr('iBase', 'vec4'), iFish = attr('iFish', 'vec4'), part = attr('aPart', 'float');
  const fishMat = glowMaterial({ additive: false, side: THREE.DoubleSide });
  const lead = iFish.x.sub(ride.s), up = smoothstep(240, 90, lead).mul(smoothstep(-90, -30, lead)).toVar();
  const t01 = fract(iFish.y.add(ride.clock.mul(0.34))).toVar();
  const LANE = HALF + 4, ARC = 13;
  const fishFrame = Fn(([v]) => { // the fish's axes in the world: x along the track (its wings), z the way it flies
    const go = normalize(vec2(iFish.z.mul(2 * LANE), float(4 * ARC).mul(float(1).sub(t01.mul(2))))).toVar();
    const forward = vec3(iBase.z.mul(go.x), go.y, iBase.w.mul(go.x)).toVar();
    const wing = vec3(iBase.w.negate(), 0, iBase.z).toVar();
    return wing.mul(v.x).add(wing.cross(forward).mul(v.y).mul(iFish.z.negate())).add(forward.mul(v.z));
  });
  const flap = sin(ride.clock.mul(26).add(iFish.w.mul(60)));
  const local = positionGeometry.add(vec3(0, abs(positionGeometry.x).mul(flap).mul(0.3).mul(part), 0)).add(vec3(sin(positionGeometry.z.mul(2.6).add(ride.clock.mul(19)).add(iFish.w.mul(40))).mul(0.07).mul(float(1).sub(part)), 0, 0));
  fishMat.positionNode = Fn(() => {
    const across = t01.mul(2).sub(1).mul(LANE).mul(iFish.z);
    const y = float(WATER + 9).add(iFish.w.mul(1.6)).add(t01.mul(float(1).sub(t01)).mul(4 * ARC)).sub(float(1).sub(up).mul(22));
    const size = smoothstep(0, 0.08, t01).mul(smoothstep(1, 0.92, t01)).mul(up).mul(iFish.w.mul(0.5).add(1.1));
    return vec3(iBase.x.add(iBase.z.mul(across)), y, iBase.y.add(iBase.w.mul(across))).add(fishFrame(local.mul(size)));
  })();
  const fNormal = varying(fishFrame(normalLocal)), fLocal = varying(positionGeometry), fPart = varying(part), fTint = varying(iFish.w);
  fishMat.colorNode = Fn(() => {
    const n = normalize(fNormal), light = abs(n.dot(vec3(0.35, 0.85, 0.4))).mul(0.6).add(0.4);
    const scales = noise2(fLocal.zy.mul(vec2(26, 40))).mul(0.35).add(0.75);
    const body = mix(vec3(0.62, 0.8, 0.86), vec3(0.02, 0.16, 0.42), smoothstep(-0.03, 0.07, fLocal.y)).mul(scales);
    const ribs = smoothstep(0.25, 0.5, abs(fract(fLocal.z.sub(abs(fLocal.x).mul(0.35)).mul(11)).sub(0.5)));
    const fin = mix(vec3(0.06, 0.55, 0.8), vec3(0.75, 0.35, 1), smoothstep(0.2, 1.2, abs(fLocal.x)).mul(fTint)).mul(ribs.mul(0.9).add(0.35));
    const eye = smoothstep(0.05, 0.03, length(fLocal.yz.sub(vec2(0.035, 0.66))));
    return glow4(mix(mix(body, vec3(0.005), eye), fin, fPart).mul(light).mul(0.85));
  })();
  const fish = instanced(flyingFish(), fishMat, count, { iBase: [4, base], iFish: [4, arches] });

  const group = new THREE.Group();
  group.name = 'RideTide';
  const walls = new THREE.Mesh(strip(ACROSS, [-1, 1]), wall), floorMesh = new THREE.Mesh(strip(8, [1]), bed);
  walls.frustumCulled = floorMesh.frustumCulled = false;
  group.add(walls, floorMesh, fish);
  scene.add(group);
  return { group, start, end };
}

export { createTide };
