import * as THREE from 'three/webgpu';
import {
  Fn, vec3, vec4, mix, sin, cos, atan, length, smoothstep, abs, fract, floor, exp, pow, uniform, step, positionLocal,
  positionWorld, normalLocal
} from 'three/tsl';
import { ride, glowMaterial, noise3, ridge, fresnel, glow4 } from './shading.js';
import { UFO } from './course.js';

// The visitor over Times Square: a lit saucer, its tractor beam, and what else the beam has picked up tonight.

const BEAM_TOP = UFO.y - 14;

function createUfo(scene) {
  const group = new THREE.Group();
  group.name = 'RideUfo';
  group.position.set(UFO.x, 0, UFO.z);
  const beamOn = uniform(0), alarm = uniform(0);

  const R = UFO.radius;
  const hull = new THREE.MeshStandardNodeMaterial({ metalness: 0.95, roughness: 0.24, side: THREE.DoubleSide });
  hull.colorNode = Fn(() => {
    const a = atan(positionLocal.z, positionLocal.x).div(6.28318);
    const r = length(positionLocal.xz);
    const seams = smoothstep(0.46, 0.5, abs(fract(a.mul(36)).sub(0.5))).max(smoothstep(0.42, 0.5, abs(fract(r.div(7.5)).sub(0.5))));
    return vec4(mix(vec3(0.3, 0.33, 0.36), vec3(0.05), seams.mul(0.75)), 1);
  })();
  hull.emissiveNode = Fn(() => {
    const p = positionLocal.toVar(), t = ride.clock;
    const a = atan(p.z, p.x).div(6.28318).add(0.5).toVar();
    const r = length(p.xz).div(R).toVar();
    // Rim lamps chasing round, segment lights underneath, veins of green in the metal
    const lamp = smoothstep(0.32, 0.12, abs(fract(a.mul(28)).sub(0.5))).mul(smoothstep(0.93, 0.965, r));
    const chase = pow(fract(a.mul(2).sub(t.mul(0.55))), 4);
    const hueShift = mix(vec3(0.35, 1, 0.25), vec3(1, 0.25, 0.75), step(0.5, fract(floor(a.mul(28)).mul(0.5))));
    const under = step(normalLocal.y, -0.1);
    const spokes = smoothstep(0.35, 0.5, abs(fract(a.mul(12).add(t.mul(0.12))).sub(0.5))).mul(smoothstep(0.9, 0.55, r)).mul(smoothstep(0.2, 0.32, r));
    const wave = pow(sin(r.mul(26).sub(t.mul(7))).mul(0.5).add(0.5), 6).mul(smoothstep(0.95, 0.4, r));
    const veins = ridge(noise3(p.mul(0.22).add(vec3(0, t.mul(0.15), 0))), 16);
    const green = vec3(0.3, 1, 0.42);
    return hueShift.mul(lamp).mul(chase.mul(8).add(1.2)).add(green.mul(under).mul(spokes.mul(1.5).add(wave.mul(1.5)).add(veins.mul(0.8))))
      .add(green.mul(alarm).mul(under).mul(1.4)).add(green.mul(0.02));
  })();
  const V = (x, y) => new THREE.Vector2(x, y);
  const saucer = new THREE.Mesh(new THREE.LatheGeometry([
    V(11, -13.5), V(20, -13), V(38, -8.5), V(R - 6, -3.2), V(R, -0.8), V(R, 0.8), V(R - 7, 3.4), V(40, 7.8), V(26, 10.5), V(23, 11)], 96), hull);
  saucer.position.y = UFO.y;

  const domeMat = glowMaterial();
  domeMat.colorNode = Fn(() => {
    const t = ride.clock, inside = noise3(positionLocal.mul(0.16).add(vec3(0, t.mul(-0.5), t.mul(0.2))));
    return glow4(mix(vec3(0.1, 0.9, 0.7), vec3(0.6, 1, 0.3), inside).mul(fresnel(1.6).mul(1.5).add(pow(inside, 3).mul(1.1)).add(0.06)));
  })();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(23.4, 40, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), domeMat);
  dome.position.y = UFO.y + 4;
  // Two of them, watching
  const alienMat = new THREE.MeshStandardNodeMaterial({ color: 0x58c46a, roughness: 0.5, emissive: 0x1f7a35, emissiveIntensity: 0.7 });
  const eyeMat = new THREE.MeshStandardNodeMaterial({ color: 0x050507, roughness: 0.08 });
  const aliens = new THREE.Group();
  for (const x of [-7, 7]) {
    const head = new THREE.Mesh(new THREE.SphereGeometry(3.6, 20, 16), alienMat);
    head.scale.set(1, 1.18, 0.95); head.position.set(x, UFO.y + 16.5, 4);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.9, 4, 6, 14), alienMat);
    body.position.set(x, UFO.y + 11.2, 4);
    aliens.add(head, body);
    for (const e of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(1.15, 14, 12), eyeMat);
      eye.scale.set(1, 1.55, 0.6); eye.rotation.z = e * 0.45; eye.position.set(x + e * 1.45, UFO.y + 16.8, 7.1);
      aliens.add(eye);
    }
  }

  // The beam: a cone of light with rings rising through it. Brightest at the edge, clear enough inside to see the city
  const beamMat = glowMaterial({ side: THREE.DoubleSide });
  beamMat.colorNode = Fn(() => {
    const y = positionWorld.y, t = ride.clock;
    const a = atan(positionLocal.z, positionLocal.x);
    const rings = pow(fract(y.mul(0.028).sub(t.mul(0.75))), 9);
    const fineRings = pow(fract(y.mul(0.13).sub(t.mul(1.6))), 14).mul(0.5);
    const shafts = noise3(vec3(cos(a).mul(5), sin(a).mul(5), t.mul(0.6).sub(y.mul(0.006))));
    const fade = smoothstep(0, 24, y).mul(0.75).add(0.25);
    const c = vec3(0.32, 1, 0.5).mul(pow(shafts, 2.2).mul(0.85).add(rings.mul(1.4)).add(fineRings).add(0.05));
    return glow4(c.mul(fade).mul(beamOn).mul(0.62));
  })();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 21, BEAM_TOP - 1, 64, 1, true), beamMat);
  beam.position.y = BEAM_TOP / 2 + 0.5;
  beam.renderOrder = 5;
  const spot = glowMaterial();
  spot.colorNode = Fn(() => {
    const r = length(positionLocal.xy);
    return glow4(vec3(0.35, 1, 0.5).mul(smoothstep(24, 15, r).mul(0.32).add(exp(abs(r.sub(20)).mul(-1.1)).mul(1.4))).mul(beamOn));
  })();
  const pool = new THREE.Mesh(new THREE.CircleGeometry(24, 64), spot);
  pool.rotation.x = -Math.PI / 2; pool.position.y = 0.6;
  const hatchMat = glowMaterial({ additive: false });
  hatchMat.colorNode = Fn(() => glow4(mix(vec3(0.5, 1, 0.65), vec3(1), smoothstep(11, 2, length(positionLocal.xy))).mul(beamOn.mul(5).add(0.4))))();
  hatchMat.side = THREE.DoubleSide;
  const hatch = new THREE.Mesh(new THREE.RingGeometry(8.6, 11.2, 48), hatchMat);
  hatch.rotation.x = Math.PI / 2; hatch.position.y = UFO.y - 13.6;
  group.add(saucer, dome, aliens, beam, pool, hatch);

  // Fellow passengers: cabs, a hot-dog cart... and a cow
  const props = [];
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const mats = Object.fromEntries(Object.entries({ cab: 0xffb400, glass: 0x10161c, white: 0xf2eee6, black: 0x17140f, pink: 0xe89a94, red: 0xd1352b, steel: 0xb8c0c4 })
    .map(([k, c]) => [k, new THREE.MeshStandardNodeMaterial({ color: c, roughness: 0.5, metalness: k === 'steel' ? 0.8 : 0.1 })]));
  const make = (parts) => {
    const g = new THREE.Group();
    for (const [mat, x, y, z, w, h, d] of parts) { const b = new THREE.Mesh(boxGeo, mats[mat]); b.position.set(x, y, z); b.scale.set(w, h, d); g.add(b); }
    return g;
  };
  const cab = () => make([['cab', 0, 0.1, 0, 1.9, 0.75, 4.7], ['glass', 0, 0.75, 0.15, 1.65, 0.62, 2.5], ['cab', 0, 1.1, 0.15, 1.6, 0.12, 2.1], ['white', 0, 1.3, 0.1, 0.35, 0.25, 0.9],
    ...[[-1, -1.5], [1, -1.5], [-1, 1.5], [1, 1.5]].map(([x, z]) => ['black', x * 0.92, -0.3, z, 0.28, 0.68, 0.68])]);
  const cow = () => make([['white', 0, 0, 0, 1, 1.05, 2.1], ['black', 0.3, 0.25, 0.35, 0.72, 0.66, 0.7], ['black', -0.35, -0.05, -0.55, 0.5, 0.8, 0.55], ['white', 0, 0.62, -1.35, 0.52, 0.6, 0.75],
    ['pink', 0, 0.48, -1.78, 0.46, 0.32, 0.18], ['black', 0.38, 0.86, -1.25, 0.3, 0.14, 0.12], ['black', -0.38, 0.86, -1.25, 0.3, 0.14, 0.12], ['pink', 0, -0.6, 0.6, 0.45, 0.22, 0.45],
    ...[[-1, -0.8], [1, -0.8], [-1, 0.85], [1, 0.85]].map(([x, z]) => ['white', x * 0.34, -0.95, z, 0.22, 0.95, 0.22])]);
  const cart = () => make([['steel', 0, 0, 0, 1.1, 1, 2.1], ['red', 0, 1.7, 0, 2, 0.16, 2.6], ['steel', 0, 1.1, 0, 0.07, 1.2, 0.07], ['cab', 0, 0.62, 0, 1, 0.2, 1.8]]);
  const floating = new THREE.Group();
  [cab, cow, cab, cart, cab, cow, cab].forEach((f, i) => {
    const g = f();
    const k = f === cow ? 1.9 : 1.15;
    g.scale.setScalar(k);
    props.push({ g, phase: i / 7, angle: i * 2.4, r: 10 + (i % 3) * 2.2, spin: 0.5 + (i % 4) * 0.22 });
    floating.add(g);
  });
  group.add(floating);
  scene.add(group);

  return {
    group, beamOn, alarm,
    update(clock) {
      saucer.rotation.y = clock * 0.25;
      const bob = Math.sin(clock * 0.9) * 1.1;
      saucer.position.y = UFO.y + bob; dome.position.y = UFO.y + 4 + bob; aliens.position.y = bob; hatch.position.y = UFO.y - 13.6 + bob;
      floating.visible = beamOn.value > 0.02;
      if (floating.visible) for (const p of props) {
        const h = (p.phase + clock * 0.03) % 1, a = p.angle + clock * 0.35;
        p.g.position.set(Math.cos(a) * p.r, 6 + h * (BEAM_TOP - 30), Math.sin(a) * p.r);
        p.g.rotation.set(clock * p.spin, a, clock * p.spin * 0.7);
      }
      group.updateMatrixWorld(true);
    }
  };
}

export { createUfo };
