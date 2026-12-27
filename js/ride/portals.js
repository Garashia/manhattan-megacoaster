import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, mix, sin, cos, atan, length, smoothstep, abs, fract, floor, exp, log, max, pow, varying, uniform, uv,
  positionGeometry, step
} from 'three/tsl';
import { ride, glowMaterial, noise3, fbm3, ridge, hash2, spectrum, glow4, rotate2 } from './shading.js';
import { LAKE, SKY_PORTAL } from './course.js';

// The whirlpool in the lake, the hole in the night sky, and the space between them.

// A spinning hole: spiral arms wound logarithmically (so they never end), a throat that falls away towards the middle
function vortexMaterial(open, { inner: a_, outer: b_ }) {
  const inner = vec3(a_.r, a_.g, a_.b), outer = vec3(b_.r, b_.g, b_.b);
  const m = glowMaterial({ side: THREE.DoubleSide });
  m.blending = THREE.NormalBlending;
  m.colorNode = Fn(() => {
    const p = varying(positionGeometry.xy).toVar();
    const r = length(p).div(max(open, 0.001)).toVar();
    const a = atan(p.y, p.x).toVar();
    const t = ride.clock;
    const depth = float(0.42).div(max(r, 0.02)).toVar(); // like looking down a tunnel
    const swirl = a.add(log(max(r, 0.01)).mul(2.6)).add(t.mul(1.5)).toVar();
    const ringP = vec3(cos(swirl).mul(1.4), sin(swirl).mul(1.4), depth.mul(1.6).sub(t.mul(1.3)));
    const n = fbm3(ringP.mul(1.5)).toVar();
    const arms = pow(sin(swirl.mul(4).add(n.mul(5))).mul(0.5).add(0.5), 2);
    const fine = ridge(noise3(ringP.mul(4.5)), 7);
    const hot = exp(r.mul(-9)).mul(1.5);
    const deep = mix(inner, outer, smoothstep(0.05, 0.85, r.add(n.mul(0.3))));
    const c = deep.mul(arms.mul(1.5).add(0.12).add(fine.mul(2))).add(mix(vec3(0.75, 0.9, 1), inner, 0.35).mul(hot)).toVar();
    // foam torn off the rim
    const rim = exp(abs(r.sub(0.93).add(n.sub(0.5).mul(0.12))).mul(-24));
    c.addAssign(mix(vec3(0.75, 0.95, 1), outer, 0.5).mul(rim).mul(1.3));
    const alpha = smoothstep(1.02, 0.9, r.add(n.sub(0.5).mul(0.16))).mul(smoothstep(0, 0.05, open));
    return vec4(c, alpha);
  })();
  return m;
}

function createPortals(scene) {
  const group = new THREE.Group();
  group.name = 'RidePortals';
  const lakeOpen = uniform(0), skyOpen = uniform(1);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(1.15, 72), vortexMaterial(lakeOpen, { inner: new THREE.Color(0x8c3dff), outer: new THREE.Color(0x14d6d0) }));
  lake.rotation.x = -Math.PI / 2;
  lake.scale.setScalar(LAKE.radius);
  lake.position.set(LAKE.x, LAKE.y + 0.22, LAKE.z);
  lake.renderOrder = 4;
  const sky = new THREE.Mesh(new THREE.CircleGeometry(1.15, 72), vortexMaterial(skyOpen, { inner: new THREE.Color(0x36e0ff), outer: new THREE.Color(0x9b35ff) }));
  sky.position.set(SKY_PORTAL.x, SKY_PORTAL.y, SKY_PORTAL.z - 2);
  sky.scale.setScalar(44);
  sky.renderOrder = 4;
  group.add(lake, sky);
  scene.add(group);
  return { group, lake, sky, lakeOpen, skyOpen };
}

const WARP_RADIUS = 13;

/** The tube through the wormhole leg: an opaque wall of light and a second, thinner layer in front of it for depth */
function createWormhole(scene, route) {
  const leg = route.legs.find((l) => l.name === 'wormhole');
  const SIDES = 40, STEP = 6;
  const build = (radius) => {
    const position = [], uvs = [], index = [];
    const c = new THREE.Vector3(), f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(0, 1, 0);
    let rings = 0;
    for (let s = leg.start; s <= leg.end; s += STEP, rings++) {
      route.position(s, c, leg); route.vec(route.fwd, s, f, leg).normalize();
      r.crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize(); u.crossVectors(r, f);
      for (let k = 0; k <= SIDES; k++) {
        const a = k / SIDES * 2 * Math.PI;
        position.push(c.x + (r.x * Math.cos(a) + u.x * Math.sin(a)) * radius, c.y + (r.y * Math.cos(a) + u.y * Math.sin(a)) * radius, c.z + (r.z * Math.cos(a) + u.z * Math.sin(a)) * radius);
        uvs.push(k / SIDES, s - leg.start);
      }
    }
    for (let i = 0; i < rings - 1; i++) for (let k = 0; k < SIDES; k++) {
      const a = i * (SIDES + 1) + k, b = a + SIDES + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(index);
    return g;
  };
  const length_ = leg.end - leg.start;

  // Streaks of light past the train: one per cell of a grid stretched along the tube
  const streaks = (angle, z, columns, long, speed, density) => {
    const cell = vec2(angle.mul(columns), z.div(long).add(ride.clock.mul(speed)));
    const id = floor(cell), f = fract(cell);
    const on = step(float(1 - density), hash2(id.add(vec2(3.7, 1.3))));
    const across = smoothstep(0.5, 0.1, abs(f.x.sub(0.5))), along = smoothstep(0, 0.75, f.y).mul(smoothstep(1, 0.92, f.y));
    return on.mul(across).mul(along);
  };

  const wall = glowMaterial({ additive: false, side: THREE.DoubleSide });
  wall.colorNode = Fn(() => {
    const angle = uv().x, z = uv().y.toVar(), t = ride.clock;
    const a = angle.mul(6.28318).add(z.mul(0.004)).toVar();
    const round = vec2(cos(a), sin(a)).toVar(); // on a circle, so the noise has no seam
    const p = vec3(round.mul(1.5), z.mul(0.02).add(t.mul(0.5))).toVar();
    const bend = fbm3(p.mul(1.3).add(vec3(0, 0, t.mul(0.2)))).toVar();
    const n = fbm3(p.mul(2.1).add(bend.mul(2.4))).toVar();
    const plasma = ridge(n, 9);
    const veins = ridge(noise3(p.mul(6).add(n.mul(3))), 14);
    const hue = z.mul(0.0011).add(bend.mul(0.5)).add(t.mul(0.03));
    const tint = mix(spectrum(hue), vec3(0.35, 0.18, 1), 0.35);
    const c = vec3(0.012, 0.004, 0.045).add(tint.mul(tint).mul(n.mul(n).mul(0.16))).add(tint.mul(tint).mul(plasma.mul(0.62))).add(spectrum(hue.add(0.35)).mul(veins.mul(0.3))).toVar();
    // hoops of light the train outruns, and star streaks
    const hoop = pow(fract(z.div(64).add(t.mul(0.35))), 26);
    c.addAssign(mix(vec3(0.3, 0.9, 1), vec3(1, 0.4, 0.9), sin(z.mul(0.01)).mul(0.5).add(0.5)).mul(hoop.mul(0.9)));
    c.addAssign(vec3(0.8, 0.92, 1).mul(streaks(angle, z, 74, 46, 1.6, 0.1)).mul(1.3));
    // daylight at the end
    const end = smoothstep(float(length_ - 260), float(length_), z);
    return glow4(c.add(vec3(0.55, 0.8, 1).mul(end.mul(end).mul(1.1))));
  })();
  const veil = glowMaterial({ side: THREE.DoubleSide });
  veil.colorNode = Fn(() => {
    const z = uv().y, t = ride.clock;
    const q = rotate2(vec2(cos(uv().x.mul(6.28318)), sin(uv().x.mul(6.28318))), z.mul(0.013).sub(t.mul(0.25)));
    const n = noise3(vec3(q.mul(2.2), z.mul(0.045).add(t.mul(1.6))));
    const wisps = pow(n, 6).mul(0.55);
    return glow4(spectrum(z.mul(0.002).add(0.55)).mul(wisps).add(vec3(1).mul(streaks(uv().x, z, 34, 30, 3.1, 0.06).mul(0.7))));
  })();
  const group = new THREE.Group();
  group.name = 'RideWormhole';
  const outer = new THREE.Mesh(build(WARP_RADIUS), wall), inner = new THREE.Mesh(build(WARP_RADIUS * 0.72), veil);
  outer.frustumCulled = inner.frustumCulled = false;
  group.add(outer, inner);
  scene.add(group);
  return { group, leg };
}

export { createPortals, createWormhole };
