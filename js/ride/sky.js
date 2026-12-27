import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, mix, sin, length, smoothstep, abs, fract, floor, exp, max, clamp, varying, uniform,
  normalize, positionGeometry, positionWorld, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, step, dot,
  normalLocal, positionLocal, screenCoordinate, interleavedGradientNoise
} from 'three/tsl';
import { ride, attr, instanced, glowMaterial, noise2, noise3, hash2, ridge, fresnel, glow4 } from './shading.js';
import { FIREWORKS } from './course.js';

// The night the train comes out into: aurora, stars, a whale made of them, and the fireworks at the end.

/** Below the horizon the sky model is black, and from a kilometre up you can see past the end of the city's ground: a
 *  wall of haze (the scene's own fog, at full strength) stands behind everything there */
function createHorizon(scene) {
  const g = new THREE.CylinderGeometry(1, 1, 1.6, 48, 1, true).translate(0, -0.794, 0);
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'RideHorizon';
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  scene.add(mesh);
  return {
    mesh,
    follow(camera, haze) { mesh.position.copy(camera.position); mesh.scale.setScalar(camera.far * 0.94); mesh.updateMatrixWorld(true); m.color.copy(haze); }
  };
}

function createAurora(scene, { steps = 12 } = {}) {
  const amount = uniform(0);
  const m = glowMaterial({ side: THREE.BackSide });
  m.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
    const t = ride.clock.mul(0.05);
    const c = vec3(0).toVar();
    // Curtains: slices through a field of folded ribbons at rising heights, green at the foot, violet at the top. Every
    // pixel starts its slices at another height, and ribbons thinner than the gap between two slices are widened, so
    // the slices never show as contour lines
    const rise = max(dir.y.add(0.1), 0.02).toVar();
    const gap = length(dir.xz).div(rise).mul(0.62 / steps).toVar();
    const sharp = clamp(float(0.36).div(gap), 1.5, 15).toVar(), level = sharp.mul(0.052).add(0.22);
    const jitter = interleavedGradientNoise(screenCoordinate.xy.add(fract(ride.clock.mul(7.3)).mul(64).floor().mul(5.588))).mul(0.42).add(0.29).toVar();
    for (let i = 0; i < steps; i++) {
      const k = jitter.add(i).div(steps).toVar();
      const p = dir.xz.mul(k.mul(0.75).add(0.85)).div(rise).mul(0.55).toVar();
      const fold = noise2(p.mul(0.8).add(vec2(t, t.mul(-0.6)))).toVar();
      const n = noise2(p.mul(vec2(1.5, 0.75)).add(fold.mul(2.6)).add(vec2(t.mul(1.4), 0)));
      const ray = noise2(p.mul(11).add(fold.mul(6))).mul(0.75).add(0.25);
      const tint = mix(mix(vec3(0.05, 1.0, 0.42), vec3(0.08, 0.62, 1.0), smoothstep(0, 0.45, k)), vec3(0.85, 0.12, 0.95), smoothstep(0.35, 0.95, k));
      c.addAssign(tint.mul(ridge(n, sharp).mul(ray)).mul(exp(k.mul(-2.1))));
    }
    const up = smoothstep(0.02, 0.2, dir.y);
    const curtain = c.mul(7.2 / steps).mul(level).mul(up).mul(smoothstep(1.05, 0.6, dir.y));
    // Stars on a cube-ish grid, twinkling; a band of them drawn together into a galaxy
    const q = dir.mul(170).toVar(), id = floor(q), f = fract(q).sub(0.5);
    const h1 = hash2(id.xy.add(id.z.mul(7.7))).toVar();
    const across = dot(dir, vec3(0.48, 0.28, 0.83)).toVar();
    const cloud = noise2(dir.xz.mul(5).add(dir.y.mul(3))).mul(0.65).add(noise2(dir.zy.mul(13)).mul(0.35)).toVar();
    const galaxy = exp(across.mul(across).mul(-22)).mul(cloud.mul(cloud)).toVar();
    const star = smoothstep(0.26, 0, length(f)).mul(step(float(0.984).sub(galaxy.mul(0.05)), h1)).mul(sin(ride.clock.mul(3).add(h1.mul(900))).mul(0.35).add(0.65));
    const stars = mix(vec3(1, 0.85, 0.7), vec3(0.7, 0.85, 1), fract(h1.mul(91))).mul(star).mul(smoothstep(0.03, 0.3, dir.y));
    // The night itself: deep blue overhead, violet where it meets the city's glow
    const night = mix(vec3(0.03, 0.014, 0.05), vec3(0.004, 0.012, 0.042), smoothstep(0, 0.55, dir.y)).mul(up.mul(0.75).add(0.25)).mul(step(0, dir.y.add(0.004)));
    return glow4(curtain.add(stars.mul(1.1)).add(night).add(mix(vec3(0.05, 0.03, 0.11), vec3(0.12, 0.07, 0.09), cloud).mul(galaxy).mul(up)).mul(amount));
  })();
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), m);
  mesh.name = 'RideAurora';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  scene.add(mesh);
  return {
    mesh, amount,
    follow(camera) { mesh.position.copy(camera.position); mesh.scale.setScalar(camera.far * 0.45); mesh.updateMatrixWorld(true); mesh.visible = amount.value > 0.01; }
  };
}

/** Bursts as closed-form ballistics: the vertex shader knows where every spark is at any time */
function createFireworks(scene, { bursts = 44, sparks = 260 } = {}) {
  const start = uniform(-1); // ride clock when the show began (< 0: no show)
  const count = bursts * sparks;
  const centre = new Float32Array(count * 4), dir = new Float32Array(count * 4), color = new Float32Array(count * 3);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const c = new THREE.Color();
  for (let b = 0, i = 0; b < bursts; b++) {
    const x = FIREWORKS.x + (rnd() - 0.5) * 380, y = 95 + rnd() * 270, z = FIREWORKS.z + (rnd() - 0.5) * 1300;
    const hue = rnd(), shape = b % 4, radius = 80 + rnd() * 100, phase = b / bursts;
    for (let k = 0; k < sparks; k++, i++) {
      centre.set([x, y, z, phase], i * 4);
      // spheres, rings, double shells and willows
      const a = rnd() * Math.PI * 2, up = shape === 1 ? (rnd() - 0.5) * 0.12 : rnd() * 2 - 1, flat = Math.sqrt(1 - up * up);
      const reach = radius * (shape === 2 && k % 2 ? 0.5 : 1) * (0.9 + rnd() * 0.14);
      dir.set([Math.cos(a) * flat * reach, up * reach, Math.sin(a) * flat * reach, rnd() + (shape === 3 ? 2 : 0)], i * 4);
      c.setHSL((hue + (shape === 2 && k % 2 ? 0.45 : 0) + rnd() * 0.05) % 1, 1, shape === 3 ? 0.62 : 0.55);
      color.set([c.r, c.g, c.b], i * 3);
    }
  }
  const m = glowMaterial();
  const iCentre = attr('iCentre', 'vec4'), iDir = attr('iDir', 'vec4');
  const PERIOD = 4.6;
  const run = max(ride.clock.sub(start), 0).div(PERIOD).sub(iCentre.w).toVar();
  const age = fract(run).mul(PERIOD).sub(0.9);
  const willow = step(1.5, iDir.w), rand = fract(iDir.w);
  const spread = (at) => float(1).sub(exp(at.max(0).mul(-2.1)));
  const worldAt = (at) => iCentre.xyz.add(iDir.xyz.mul(spread(at))).add(vec3(0, at.max(0).pow(2).mul(mix(float(-5), float(-13), willow)), 0))
    // before it bursts: one tight rising trail
    .sub(vec3(0, at.min(0).negate().mul(rand.mul(0.5).add(0.75)).mul(190), 0));
  m.vertexNode = Fn(() => {
    // Each spark is a streak from where it was a moment ago to where it is
    const head = cameraViewMatrix.mul(vec4(worldAt(age), 1)).toVar();
    const tail = cameraViewMatrix.mul(vec4(worldAt(max(age.sub(mix(float(0.09), float(0.3), willow).mul(age.max(0).add(1))), age.min(0))), 1)).toVar();
    const size = max(float(1.1), head.z.negate().mul(0.0026)).mul(rand.mul(0.6).add(0.7)).toVar();
    const dir2 = head.xy.sub(tail.xy).add(vec2(0, 0.0001)).toVar();
    dir2.assign(normalize(dir2));
    const view = mix(tail, head, positionGeometry.y.mul(0.5).add(0.5)).toVar();
    view.xy.addAssign(vec2(dir2.y, dir2.x.negate()).mul(positionGeometry.x).add(dir2.mul(positionGeometry.y)).mul(size));
    return cameraProjectionMatrix.mul(view);
  })();
  const life = varying(age), flick = varying(rand), long = varying(willow), begun = varying(step(0, run).mul(step(0, start)));
  const tint = varying(attr('iColor', 'vec3')), local = varying(positionGeometry.xy);
  m.colorNode = Fn(() => {
    const dotShape = exp(local.x.mul(local.x).mul(-4)).mul(smoothstep(-1, 0.75, local.y)).mul(smoothstep(1, 0.8, local.y)); // brightest at its head
    const fade = exp(life.max(0).mul(mix(float(-0.85), float(-0.6), long))).mul(smoothstep(3.7, 2.6, life));
    const twinkle = mix(float(1), step(0.45, fract(ride.clock.mul(9).add(flick.mul(37)))), smoothstep(0.9, 1.8, life));
    const flash = exp(life.max(0).mul(-7)).mul(3);
    const rising = step(life, 0).mul(step(0.86, flick)).mul(0.5);
    const c = mix(tint, vec3(1, 0.95, 0.85), flash.mul(0.25).min(1)).mul(step(0, life).mul(fade).mul(twinkle).mul(float(5).add(flash)).add(rising));
    return glow4(c.mul(dotShape).mul(begun));
  })();
  const mesh = instanced(new THREE.PlaneGeometry(2, 2), m, count, { iCentre: [4, centre], iDir: [4, dir], iColor: [3, color] });
  mesh.name = 'RideFireworks';
  scene.add(mesh);
  return { mesh, start, period: PERIOD, bursts };
}

/** A whale of light that swims beside the train */
function createWhale(scene) {
  const LENGTH = 105, g = new THREE.BufferGeometry(), position = [], normal = [], info = [], index = [];
  // Body: ellipses along the spine, head first
  const profile = (u) => Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62)), 0.8) * (1 - u * 0.25);
  const N = 40, K = 20;
  for (let i = 0; i <= N; i++) {
    const u = i / N, r = 11.5 * profile(Math.min(0.995, Math.max(0.004, u))) + 0.5;
    for (let k = 0; k <= K; k++) {
      const a = k / K * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      position.push(c * r, s * r * (s < 0 ? 0.95 : 0.78), (u - 0.45) * LENGTH);
      normal.push(c, s, 0); info.push(u, s);
    }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { const a = i * (K + 1) + k, b = a + K + 1; index.push(a, a + 1, b, b, a + 1, b + 1); }
  // Fins & fluke: thin leaves, both sides
  const leaf = (root, tip, chord, sweep, u0) => {
    const n = 8;
    for (const side of [-1, 1]) for (const face of [1, -1]) {
      const first = position.length / 3;
      for (let i = 0; i <= n; i++) {
        const t = i / n, w = chord * Math.sqrt(Math.max(0.02, 1 - t)) * (0.55 + 0.6 * t * (1 - t) * 2);
        for (const e of [-1, 1]) {
          position.push(side * (root[0] + (tip[0] - root[0]) * t), root[1] + (tip[1] - root[1]) * t, root[2] + sweep * t * t + e * w);
          normal.push(0, face, 0); info.push(u0 + 0.05 * t, -0.4);
        }
      }
      for (let i = 0; i < n; i++) { const a = first + i * 2; index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    }
  };
  leaf([7, -5, -14], [36, -13, -14], 6.5, 17, 0.3);
  leaf([0.5, 0, 56], [21, 1.5, 56], 6.5, 9, 0.98);
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aWhale', new THREE.Float32BufferAttribute(info, 2));
  g.setIndex(index);
  const amount = uniform(0);
  const m = glowMaterial({ side: THREE.DoubleSide });
  const inf = attr('aWhale', 'vec2');
  m.positionNode = Fn(() => {
    const u = inf.x, t = ride.clock.mul(1.5);
    const swim = sin(t.sub(u.mul(3.4))).mul(u.mul(u).mul(13).add(1.2));
    const flap = sin(t.mul(0.9)).mul(smoothstep(8, 36, abs(positionLocal.x))).mul(step(u, 0.6)).mul(11);
    return positionLocal.add(vec3(0, swim.add(flap), 0));
  })();
  const u = varying(inf.x), belly = varying(inf.y), local = varying(positionLocal), nrm = varying(normalLocal);
  m.colorNode = Fn(() => {
    const rim = fresnel(1.7);
    const id = floor(local.mul(1.4)), f = fract(local.mul(1.4)).sub(0.5);
    const h = hash2(id.xy.add(id.z.mul(3.1)));
    const stars = smoothstep(0.36, 0, length(f)).mul(step(0.9, h)).mul(sin(ride.clock.mul(4).add(h.mul(300))).mul(0.4).add(0.6));
    const flow = ridge(noise3(vec3(local.xy.mul(0.12), local.z.mul(0.05).sub(ride.clock.mul(0.35)))), 9);
    const pleats = smoothstep(0.35, 0.5, abs(fract(nrm.x.mul(7)).sub(0.5))).mul(smoothstep(-0.25, -0.7, belly)).mul(smoothstep(0.55, 0.15, u));
    const eye = exp(length(vec2(u.sub(0.17).mul(70), belly.add(0.18).mul(14))).mul(-1.6)).mul(4);
    const tint = mix(vec3(0.12, 1, 0.75), vec3(0.62, 0.3, 1), smoothstep(0, 1, u.add(sin(ride.clock.mul(0.5)).mul(0.2))));
    return glow4(tint.mul(rim.mul(1.25).add(flow.mul(0.8)).add(pleats.mul(0.5)).add(0.045)).add(vec3(0.8, 0.95, 1).mul(stars.mul(1.7).add(eye))).mul(amount));
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'RideWhale';
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { mesh, amount };
}

export { createHorizon, createAurora, createFireworks, createWhale };
