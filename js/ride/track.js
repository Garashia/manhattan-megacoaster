import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3, vec4, mix, sin, cos, exp, abs, fract, smoothstep, step, varying, positionLocal, positionWorld, normalView,
  positionView, normalize, dot, max, pow
} from 'three/tsl';
import { KIND, HEART } from './route.js';
import { placeColumns } from './clearance.js';
import { ride, themeColors, attr, hash1, spectrum } from './shading.js';

// The rails: a box-spine track extruded along the ride line, its energy strips lit by the running train. On stretches
// flagged `build` the shader assembles it out of flying pieces just ahead of the train and drops it behind.

const PART = { rail: 0, spine: 1, light: 2, tie: 3, column: 4 };
const CHUNK = 180;
const TIE_STEP = 4;
const GAUGE = 0.86;

function createTrackMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.9, roughness: 0.3 });
  const info = attr('aTrack', 'vec4'); // distance, part, around (0..1), theme + build / 2
  const s = varying(info.x), part = varying(info.y), around = varying(info.z), code = varying(info.w);
  const building = step(0.25, fract(info.w));
  const building01 = varying(building);
  const isPart = (p) => float(1).sub(step(0.5, abs(part.sub(p))));

  // Pieces fly in from all round and lock on ahead; behind the train the track lets go and falls
  m.positionNode = Fn(() => {
    const piece = info.x.div(TIE_STEP).floor();
    const seed = hash1(piece.add(info.y.mul(37)));
    const ahead = info.x.sub(ride.s);
    const loose = smoothstep(60, 235, ahead.add(seed.mul(45)));
    const a = seed.mul(6.283).add(loose.mul(5));
    const fly = vec3(cos(a).mul(34), sin(a).mul(26).add(10), cos(a.mul(3)).mul(14)).mul(loose.mul(loose));
    const behind = max(ahead.negate().sub(70).sub(seed.mul(20)), 0);
    const fall = vec3(sin(seed.mul(40)).mul(behind).mul(0.05), behind.mul(behind).mul(-0.006), 0);
    const rigid = step(2.5, info.y); // ties & columns move as pieces, the tubes keep their line until they fall
    return positionLocal.add(fly.mul(rigid).add(fall).mul(building));
  })();
  const reach = ride.s.add(185);
  m.maskNode = building01.lessThan(0.5).or(part.greaterThan(2.5)).or(s.lessThan(reach));

  const [energy, accent] = themeColors(code.floor());
  const near = exp(abs(s.sub(ride.s)).mul(-0.022));
  // Light runs along the strips towards the train's future
  const pulse = pow(fract(s.mul(1 / 46).sub(ride.clock.mul(1.7))), 7);
  const dash = smoothstep(0.35, 0.5, abs(fract(s.mul(0.25)).sub(0.5)));
  const chevron = smoothstep(0.42, 0.5, abs(fract(s.mul(1 / 7).add(abs(around.sub(0.5)).mul(2.4)).sub(ride.clock.mul(1.2))).sub(0.5)));
  const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
  const sheen = spectrum(facing.mul(0.9).add(s.mul(0.006)));

  m.colorNode = Fn(() => {
    const metal = mix(vec3(0.5, 0.52, 0.56), energy, 0.35);
    const spine = mix(vec3(0.05, 0.055, 0.07), sheen, 0.16);
    return vec4(mix(metal, spine, isPart(PART.spine).add(isPart(PART.column)).min(1)), 1);
  })();
  m.roughnessNode = mix(float(0.24), float(0.42), isPart(PART.column));
  m.emissiveNode = Fn(() => {
    const strip = mix(energy, accent, pulse).mul(float(0.9).add(pulse.mul(5)).add(near.mul(1.3)).add(ride.beat.mul(1.1)));
    const spine = energy.mul(chevron.mul(float(0.5).add(near.mul(1.4)))).add(sheen.mul(pow(float(1).sub(facing), 4)).mul(0.6));
    const rails = accent.mul(near.mul(0.1).add(dash.mul(0.05)));
    const rise = pow(fract(positionWorld.y.mul(0.045).sub(ride.clock.mul(0.6))), 12);
    const column = energy.mul(rise.mul(3).add(0.05));
    const front = exp(abs(s.sub(reach)).mul(-0.12)).mul(building01).mul(14);
    return strip.mul(isPart(PART.light)).add(spine.mul(isPart(PART.spine))).add(rails.mul(isPart(PART.rail)))
      .add(rails.mul(isPart(PART.tie))).add(column.mul(isPart(PART.column))).add(accent.mul(front));
  })();
  return m;
}

function createTrack(scene, route) {
  const group = new THREE.Group();
  group.name = 'RideTrack';
  const material = createTrackMaterial();
  const C = new THREE.Vector3(), F = new THREE.Vector3(), U = new THREE.Vector3(), R = new THREE.Vector3();
  const frame = (i) => {
    C.fromArray(route.pos, i * 3); F.fromArray(route.fwd, i * 3); U.fromArray(route.up, i * 3); R.crossVectors(F, U).normalize();
  };

  // [part, sides, radius, right, up] tubes; the strips sit outside the rails, the spine below them
  const TUBES = [
    [PART.rail, 6, 0.12, -GAUGE, -HEART], [PART.rail, 6, 0.12, GAUGE, -HEART],
    [PART.spine, 8, 0.44, 0, -HEART - 0.95],
    [PART.light, 4, 0.085, -GAUGE - 0.3, -HEART - 0.12], [PART.light, 4, 0.085, GAUGE + 0.3, -HEART - 0.12]
  ];

  function buildChunk(a, b) {
    const position = [], normal = [], info = [], index = [];
    const vertex = (x, y, z, nx, ny, nz, s, part, around, code) => {
      position.push(x, y, z); normal.push(nx, ny, nz); info.push(s, part, around, code);
      return position.length / 3 - 1;
    };
    const codeAt = (i) => route.theme[i] + route.build[i] * 0.5;
    const rings = [];
    for (let i = a; ; i = Math.min(b, i + 2)) { rings.push(i); if (i === b) break; }
    for (const [part, sides, radius, right, up] of TUBES) {
      let previous = -1;
      for (const i of rings) {
        frame(i);
        const first = position.length / 3;
        for (let k = 0; k <= sides; k++) {
          const t = (k + 0.5) / sides * 2 * Math.PI, c = Math.cos(t), sn = Math.sin(t);
          const nx = R.x * c + U.x * sn, ny = R.y * c + U.y * sn, nz = R.z * c + U.z * sn;
          vertex(C.x + R.x * right + U.x * up + nx * radius, C.y + R.y * right + U.y * up + ny * radius,
            C.z + R.z * right + U.z * up + nz * radius, nx, ny, nz, i, part, k / sides, codeAt(i));
        }
        if (previous >= 0) for (let k = 0; k < sides; k++) index.push(previous + k, first + k + 1, first + k, previous + k, previous + k + 1, first + k + 1);
        previous = first;
      }
    }

    // A square beam from p to q (offsets along right / up from the sample's centre)
    const P = new THREE.Vector3(), Q = new THREE.Vector3(), D = new THREE.Vector3(), N = new THREE.Vector3(), W = new THREE.Vector3();
    const beam = (p, q, wide, part, s, code, taper = 1) => {
      D.subVectors(q, p).normalize();
      N.copy(F).addScaledVector(D, -F.dot(D));
      if (N.lengthSq() < 0.05) N.set(1, 0, 0).addScaledVector(D, -D.x);
      N.normalize(); W.crossVectors(D, N);
      for (let k = 0; k < 4; k++) {
        const n = k & 1 ? W : N, sign = k < 2 ? 1 : -1, t = k & 1 ? N : W;
        const v = [];
        for (const [end, w] of [[p, wide], [q, wide * taper]]) for (const e of [-1, 1]) {
          v.push(vertex(end.x + (n.x * sign + t.x * e) * w, end.y + (n.y * sign + t.y * e) * w, end.z + (n.z * sign + t.z * e) * w,
            n.x * sign, n.y * sign, n.z * sign, s, part, 0, code));
        }
        const flip = (sign > 0) === (k % 2 === 0);
        if (flip) index.push(v[0], v[2], v[1], v[1], v[2], v[3]); else index.push(v[0], v[1], v[2], v[1], v[3], v[2]);
      }
    };
    const point = (out, right, up) => out.copy(C).addScaledVector(R, right).addScaledVector(U, up);
    for (let i = Math.ceil(a / TIE_STEP) * TIE_STEP; i < b; i += TIE_STEP) {
      frame(i);
      const code = codeAt(i);
      beam(point(P, -GAUGE - 0.35, -HEART - 0.12), point(Q, GAUGE + 0.35, -HEART - 0.12), 0.07, PART.tie, i, code);
      for (const side of [-1, 1]) beam(point(P, 0, -HEART - 0.8), point(Q, side * GAUGE, -HEART - 0.1), 0.08, PART.tie, i, code);
    }
    for (const c of columns) {
      if (c.s < a || c.s >= b) continue;
      P.set(c.x, -2, c.z); Q.set(c.x, c.top, c.z);
      F.set(1, 0, 0);
      beam(P, Q, 0.62, PART.column, c.s, codeAt(c.s), 0.55);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('aTrack', new THREE.Float32BufferAttribute(info, 4));
    g.setIndex(index);
    g.computeBoundingSphere();
    g.boundingSphere.radius += 40; // the pieces that fly in
    const mesh = new THREE.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  const { columns } = placeColumns(route);
  const ranges = [];
  for (const leg of route.legs) {
    let start = -1;
    for (let i = leg.start; i <= leg.end + 1; i++) {
      const rail = i <= leg.end && route.kind[i] === KIND.rail;
      if (rail && start < 0) start = i;
      if (!rail && start >= 0) { if (i - 1 - start > 4) ranges.push([start, i - 1]); start = -1; }
    }
  }
  for (const [a, b] of ranges) {
    const n = Math.max(1, Math.round((b - a) / CHUNK));
    const leg = route.legAt(a);
    for (let k = 0; k < n; k++) {
      const chunk = buildChunk(Math.round(a + (b - a) * k / n), Math.round(a + (b - a) * (k + 1) / n));
      chunk.name = 'RideTrackChunk';
      chunk.userData.leg = leg;
      group.add(chunk);
    }
  }
  scene.add(group);
  return {
    group, material, ranges, chunks: group.children.length,
    /** Only the track of the time the train is in: at sunset there is no midnight track on the same avenue */
    show(leg) { for (const chunk of group.children) chunk.visible = chunk.userData.leg === leg; }
  };
}

export { createTrack };
