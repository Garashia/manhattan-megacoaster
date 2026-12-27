import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3, vec4, mix, sin, abs, smoothstep, fract, exp, length, pow, varying, uniform, positionLocal, attribute,
  normalView, positionView, normalize, dot, step
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ride, themeColors, glowMaterial, noise3, spectrum, glow4 } from './shading.js';

// The train: five cars lofted from rounded sections, wings and rockets for the parts without track, riders with their
// hands up. Local axes: -z forwards, y up, origin at the rider's heart line.

const CAR_LENGTH = 4.1;
const CARS = 5;

// Surface through superellipse sections [z, centre y, half width, half height, squareness]
function loft(sections, sides = 28) {
  const position = [], index = [];
  sections.forEach(([z, y, w, h, n]) => {
    for (let k = 0; k <= sides; k++) {
      const a = k / sides * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / n;
      position.push(Math.sign(c) * Math.abs(c) ** e * w, y + Math.sign(s) * Math.abs(s) ** e * h, z);
    }
  });
  const row = sides + 1;
  for (let i = 0; i < sections.length - 1; i++) for (let k = 0; k < sides; k++) { const a = i * row + k, b = a + row; index.push(a, a + 1, b, b, a + 1, b + 1); }
  for (const [i, flip] of [[0, true], [sections.length - 1, false]]) {
    const [z, y] = sections[i], centre = position.length / 3;
    position.push(0, y, z);
    for (let k = 0; k < sides; k++) index.push(...(flip ? [centre, i * row + k + 1, i * row + k] : [centre, i * row + k, i * row + k + 1]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const plain = (g) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k); return g; };
const at = (g, x, y, z, rx = 0, ry = 0, rz = 0) => plain(g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)));
const tint = (g, hex) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};

function createTrain(scene) {
  const theme = uniform(0), wings = uniform(0), outside = uniform(0);
  const [energy, accent] = themeColors(theme);

  // Pearl paint: the colour turns with the angle, with a carbon belly and a clear lacquer on top
  const paint = new THREE.MeshPhysicalNodeMaterial({ metalness: 0.55, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.06 });
  const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
  paint.colorNode = Fn(() => {
    const p = positionLocal;
    const pearl = mix(vec3(0.72, 0.03, 0.05), vec3(0.95, 0.28, 0.03), smoothstep(0.25, 1, facing)).add(spectrum(facing.mul(1.3).add(p.z.mul(0.05))).mul(0.12));
    const stripe = smoothstep(0.03, 0, abs(abs(p.x).sub(0.42)).sub(0.07)).mul(step(-0.35, p.y));
    const belly = smoothstep(-0.72, -0.8, p.y);
    return vec4(mix(mix(pearl, vec3(0.95, 0.93, 0.88), stripe), vec3(0.02, 0.022, 0.028), belly), 1);
  })();
  paint.emissiveNode = Fn(() => {
    const p = positionLocal;
    const seam = exp(abs(p.y.add(0.78)).mul(-60));
    // Seen from outside it carries its own light, or it would be lost in the night
    const rim = pow(float(1).sub(facing), 2);
    return energy.mul(seam).mul(float(1.6).add(ride.beat.mul(2)).add(ride.thrust.mul(3)).add(outside.mul(2)))
      .add(mix(vec3(0.5, 0.05, 0.03), energy, rim.mul(0.6)).mul(rim.mul(0.55).add(0.1)).mul(outside));
  })();

  const trim = new THREE.MeshStandardNodeMaterial({ color: 0x15181d, roughness: 0.55, metalness: 0.4 });
  const cloth = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.75 });
  const lamp = glowMaterial({ additive: false });
  lamp.colorNode = Fn(() => glow4(mix(vec3(1, 0.96, 0.86), energy, 0.25).mul(4.5)))();
  const meter = glowMaterial();
  meter.colorNode = Fn(() => { // the bar across the dash fills with speed
    const x = positionLocal.x.div(1.16).add(0.5), fill = ride.speed.div(110);
    const cell = smoothstep(0.5, 0.38, abs(fract(x.mul(26)).sub(0.5)));
    return glow4(mix(energy, accent, x).mul(step(x, fill).mul(0.8).add(0.03)).mul(cell));
  })();

  const hullSections = (nose) => nose
    ? [[-3.5, -0.92, 0.04, 0.03, 2], [-3.3, -0.9, 0.3, 0.1, 2.1], [-2.9, -0.86, 0.6, 0.19, 2.3], [-2.3, -0.8, 0.86, 0.29, 2.7], [-1.6, -0.74, 1.0, 0.37, 3.2], [-0.9, -0.71, 1.06, 0.41, 3.8], [0.6, -0.72, 1.07, 0.42, 4], [1.6, -0.74, 1.02, 0.4, 3.8], [1.85, -0.76, 0.94, 0.34, 3.4]]
    : [[-1.9, -0.76, 0.92, 0.32, 3.4], [-1.7, -0.74, 1.02, 0.4, 3.8], [0, -0.72, 1.07, 0.42, 4], [1.6, -0.74, 1.02, 0.4, 3.8], [1.85, -0.76, 0.94, 0.34, 3.4]];

  const cars = [];
  const shirts = [0x2f6fde, 0xf4d03f, 0xe84393, 0x27ae60, 0xffffff, 0x8e44ad, 0xe67e22, 0x16a2b8], skins = [0xf0c4a0, 0xc68642, 0x8d5524, 0xe8b48c, 0x5c3a21];
  const hairs = [0x1b130e, 0x4a2c17, 0xc9a15a, 0x7a1f1f, 0x2b2b2b];
  let person = 3;
  for (let i = 0; i < CARS; i++) {
    const car = new THREE.Group(), nose = i === 0;
    const hull = [loft(hullSections(nose))];
    for (const x of [-1, 1]) hull.push(loft([[-1.0, -0.36, 0.05, 0.05, 2.4], [-0.6, -0.3, 0.075, 0.17, 2.6], [1.3, -0.28, 0.075, 0.2, 2.6], [1.75, -0.36, 0.05, 0.07, 2.4]], 12).translate(x * 0.98, 0, 0));
    car.add(new THREE.Mesh(mergeGeometries(hull.map(plain)), paint));

    const dark = [], people = [], front = [];
    const rows = [0.1, 1.25];
    rows.forEach((z, row) => {
      for (const x of [-0.46, 0.46]) {
        dark.push(at(new THREE.CapsuleGeometry(0.2, 0.5, 4, 10).scale(1.25, 1, 0.55), x, 0.02, z + 0.42, -0.2));
        dark.push(at(new THREE.BoxGeometry(0.62, 0.18, 0.6), x, -0.4, z + 0.12));
        const shirt = shirts[person % shirts.length], skin = skins[(person * 3) % skins.length], hair = hairs[(person * 7) % hairs.length];
        person += 5;
        const list = nose && row === 0 ? front : people;
        list.push(tint(at(new THREE.CapsuleGeometry(0.19, 0.36, 5, 12).scale(1.12, 1, 0.8), x, -0.02, z + 0.2, -0.12), shirt));
        list.push(tint(at(new THREE.SphereGeometry(0.15, 14, 12).scale(0.94, 1.12, 1), x, 0.5, z + 0.17), skin));
        list.push(tint(at(new THREE.SphereGeometry(0.163, 14, 8, 0, Math.PI * 2, 0, 1.7), x, 0.53, z + 0.19, 0.45), hair));
        for (const s of [-1, 1]) { // hands up!
          list.push(tint(at(new THREE.CapsuleGeometry(0.052, 0.34, 4, 8), x + s * 0.27, 0.38, z + 0.14, -0.15, 0, -s * 0.28), shirt));
          list.push(tint(at(new THREE.CapsuleGeometry(0.043, 0.3, 4, 8), x + s * 0.35, 0.76, z + 0.07, -0.25, 0, -s * 0.1), skin));
        }
        list.push(tint(at(new THREE.CapsuleGeometry(0.085, 0.4, 4, 8), x, -0.27, z - 0.16, Math.PI / 2), 0x26324a));
      }
      dark.push(at(new THREE.CapsuleGeometry(0.035, 1.5, 4, 8), 0, -0.08, z - 0.28, 0, 0, Math.PI / 2)); // lap bar
    });
    for (const z of [-1.1, 1.1]) for (const x of [-1, 1]) dark.push(at(new THREE.CylinderGeometry(0.17, 0.17, 0.16, 16), x * 0.86, -1.1, z, 0, 0, Math.PI / 2));
    dark.push(at(new THREE.BoxGeometry(1.5, 0.12, 2.9), 0, -1.08, 0));
    car.add(new THREE.Mesh(mergeGeometries(dark), trim));
    car.add(new THREE.Mesh(mergeGeometries(people), cloth));
    if (nose) {
      const frontRow = new THREE.Mesh(mergeGeometries(front), cloth);
      frontRow.name = 'frontRow';
      car.add(frontRow);
      const lamps = [-1, 1].map((x) => at(new THREE.SphereGeometry(0.13, 14, 10).scale(1.6, 0.5, 1), x * 0.62, -0.72, -2.72));
      car.add(new THREE.Mesh(mergeGeometries(lamps), lamp));
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.05, 0.012), meter);
      bar.position.set(0, -0.362, -1.5); bar.rotation.x = -1.45;
      car.add(bar);
    }
    scene.add(car);
    cars.push(car);
  }

  // Wings unfold from the lead and last cars; the shader sweeps them out
  const wingMat = new THREE.MeshStandardNodeMaterial({ metalness: 0.7, roughness: 0.25, side: THREE.DoubleSide });
  wingMat.positionNode = Fn(() => {
    const p = positionLocal, span = abs(p.x).sub(0.95).max(0);
    const flex = span.mul(span).mul(0.012).mul(sin(ride.clock.mul(5)).mul(0.3).add(1));
    return vec3(p.x.sign().mul(span.mul(wings).add(0.95)), p.y.add(flex), p.z.add(span.mul(float(1).sub(wings)).mul(0.8)));
  })();
  const spanAt = varying(abs(positionLocal.x));
  wingMat.colorNode = vec4(0.1, 0.11, 0.14, 1);
  wingMat.emissiveNode = Fn(() => {
    const ribs = smoothstep(0.4, 0.5, abs(fract(spanAt.mul(0.9)).sub(0.5)));
    const flow = pow(fract(spanAt.mul(0.18).sub(ride.clock.mul(1.1))), 5);
    return mix(energy, accent, flow).mul(ribs.mul(0.7).add(flow.mul(2.4)).add(0.1)).mul(wings);
  })();
  const wing = (span, root, tip, sweep) => {
    const position = [], index = [], n = 10;
    for (const side of [-1, 1]) {
      const first = position.length / 3;
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = side * (0.95 + span * t), c = root + (tip - root) * t;
        position.push(x, -0.45 + t * 0.35, sweep * t - c / 2, x, -0.45 + t * 0.35, sweep * t + c / 2);
      }
      for (let i = 0; i < n; i++) { const a = first + i * 2; index.push(...(side > 0 ? [a, a + 1, a + 2, a + 2, a + 1, a + 3] : [a, a + 2, a + 1, a + 2, a + 3, a + 1])); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); g.setIndex(index); g.computeVertexNormals();
    return g;
  };
  const wingMeshes = [new THREE.Mesh(wing(5.4, 2, 0.7, 2.1), wingMat), new THREE.Mesh(wing(3, 1.5, 0.6, 1.5), wingMat)];
  cars[0].add(wingMeshes[0]); cars[CARS - 1].add(wingMeshes[1]);

  // Rocket flames: a cone whose noise races backwards, with shock diamonds
  const flameMat = glowMaterial({ side: THREE.DoubleSide });
  const along = varying(positionLocal.z), out = varying(positionLocal.xy);
  flameMat.positionNode = Fn(() => positionLocal.mul(vec3(1, 1, ride.thrust.mul(0.9).add(0.1).mul(sin(ride.clock.mul(61)).mul(0.07).add(1)))))();
  flameMat.colorNode = Fn(() => {
    const t = along.div(7);
    const n = noise3(vec3(out.mul(5), along.mul(1.4).sub(ride.clock.mul(26))));
    const diamonds = pow(sin(along.mul(4.6)).mul(0.5).add(0.5), 3).mul(exp(t.mul(-3)));
    const c = mix(vec3(0.55, 0.8, 1), mix(vec3(1, 0.55, 0.12), vec3(1, 0.12, 0.02), t), smoothstep(0, 0.35, t));
    return glow4(c.mul(smoothstep(t, t.add(0.35), n.add(0.25))).mul(float(1).sub(t).max(0)).mul(diamonds.mul(3).add(1.6)).mul(ride.thrust).mul(2.2));
  })();
  const flames = new THREE.Group();
  for (const x of [-0.6, 0.6]) {
    for (const r of [0.34, 0.2]) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.02, r, 7, 14, 8, true).rotateX(Math.PI / 2).translate(0, 0, 3.5), flameMat);
      f.position.set(x, -0.75, 1.8);
      flames.add(f);
    }
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.5, 16, 1, true).rotateX(Math.PI / 2), trim);
    bell.position.set(x, -0.75, 1.95);
    cars[CARS - 1].add(bell);
  }
  cars[CARS - 1].add(flames);

  // Ribbons of light left by the wing tips
  const LINKS = 46, trailGeo = new THREE.BufferGeometry();
  const trailPos = new THREE.BufferAttribute(new Float32Array(LINKS * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const trailT = new Float32Array(LINKS * 4 * 2), trailIndex = [];
  for (let w = 0; w < 2; w++) for (let i = 0; i < LINKS; i++) {
    const v = (w * LINKS + i) * 2;
    trailT.set([i / (LINKS - 1), 0, i / (LINKS - 1), 1], v * 2);
    if (i < LINKS - 1) trailIndex.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
  }
  trailGeo.setAttribute('position', trailPos);
  trailGeo.setAttribute('aTrail', new THREE.BufferAttribute(trailT, 2));
  trailGeo.setIndex(trailIndex);
  const trailMat = glowMaterial({ side: THREE.DoubleSide });
  const trailAmount = uniform(0), tv = varying(attribute('aTrail', 'vec2'));
  trailMat.colorNode = Fn(() => {
    const core = smoothstep(0.5, 0, abs(tv.y.sub(0.5)));
    const fade = pow(float(1).sub(tv.x), 1.6);
    const flick = noise3(vec3(tv.x.mul(30).sub(ride.clock.mul(6)), tv.y.mul(2), 0)).mul(0.6).add(0.6);
    return glow4(mix(accent, energy, tv.x).mul(core.mul(core)).mul(fade).mul(flick).mul(trailAmount).mul(2.6));
  })();
  const trail = new THREE.Mesh(trailGeo, trailMat);
  trail.frustumCulled = false;
  scene.add(trail);

  // From far away the train is a few pixels: a comet of light shows where it is
  const haloMat = glowMaterial(), haloAmount = uniform(0);
  haloMat.colorNode = Fn(() => {
    const r = length(positionLocal.xy);
    return glow4(mix(energy, vec3(1, 0.95, 0.85), exp(r.mul(-9))).mul(exp(r.mul(-7)).mul(1.5).add(exp(r.mul(-40)).mul(7))).mul(smoothstep(1, 0.6, r)).mul(haloAmount));
  })();
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), haloMat);
  halo.name = 'RideHalo'; halo.frustumCulled = false; halo.visible = false;
  scene.add(halo);

  const F = new THREE.Vector3(), U = new THREE.Vector3(), R = new THREE.Vector3(), B = new THREE.Vector3(), M = new THREE.Matrix4(), P = new THREE.Vector3();
  const placeCar = (car, route, s, leg, trick) => {
    route.position(s, car.position, leg);
    route.vec(route.fwd, s, F, leg).normalize(); route.vec(route.up, s, U, leg).normalize();
    if (trick) U.applyAxisAngle(F, trick);
    R.crossVectors(F, U).normalize(); U.crossVectors(R, F); B.copy(F).negate();
    car.quaternion.setFromRotationMatrix(M.makeBasis(R, U, B));
  };

  return {
    cars, wings, theme, outside, trailAmount, flames,
    frontRow: cars[0].getObjectByName('frontRow'),
    meshes: [...cars, trail],
    /** `camera`: null from the front seat */
    update(route, s, leg, camera, showTrail, trick = 0) {
      cars.forEach((car, i) => {
        const cs = s - i * CAR_LENGTH;
        car.visible = cs >= leg.start;
        if (car.visible) placeCar(car, route, cs, leg, trick);
      });
      const far = camera ? camera.position.distanceTo(cars[0].position) : 0, wide = Math.max(0.7, far * 0.016);
      halo.visible = far > 60;
      if (halo.visible) {
        haloAmount.value = Math.min(1, (far - 60) / 60);
        halo.position.copy(cars[2].visible ? cars[2].position : cars[0].position); halo.quaternion.copy(camera.quaternion); halo.scale.setScalar(far * 0.13);
        halo.updateMatrixWorld(true);
      }
      trail.visible = showTrail && trailAmount.value > 0.01;
      if (trail.visible) {
        const span = 0.95 + 5.4 * wings.value;
        for (let i = 0; i < LINKS; i++) {
          const ts = s - 1.8 - i * 3.6;
          route.position(ts, P, leg);
          route.vec(route.fwd, ts, F, leg); route.vec(route.up, ts, U, leg); R.crossVectors(F, U).normalize();
          for (let w = 0; w < 2; w++) for (const e of [0, 1]) {
            const o = (w * LINKS + i) * 2 + e, side = (w ? 1 : -1) * (span + (e - 0.5) * wide);
            trailPos.setXYZ(o, P.x + R.x * side - U.x * 0.1, P.y + R.y * side - U.y * 0.1, P.z + R.z * side - U.z * 0.1);
          }
        }
        trailPos.needsUpdate = true;
      }
      for (const car of cars) car.updateMatrixWorld(true);
    }
  };
}

export { createTrain, CAR_LENGTH, CARS };
