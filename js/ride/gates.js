import * as THREE from 'three/webgpu';
import {
  Fn, uniformArray, float, vec2, vec3, vec4, mix, sin, atan, length, smoothstep, step, abs, fract, exp, max, pow,
  varying, positionGeometry, normalize, dot, positionView, normalFlat, cameraPosition, positionWorld, reflect, int, clamp
} from 'three/tsl';
import {
  ride, attr, instanced, glowMaterial, rotateByQuat, noise2, noise3, hash1, spectrum, glow4, ridge
} from './shading.js';
import { cityUniforms } from '../tsl-materials.js';

// Things the train goes through: energy rings and the crystal walls that burst when it hits them.

const STYLES = {
  boost: { a: 0xff7a1a, b: 0xffe27a, flame: 0.55, radius: 7.2 },
  fire: { a: 0xff2a08, b: 0xffb01f, flame: 1, radius: 8.6 },
  warp: { a: 0x6a35ff, b: 0x4ff2ff, flame: 0.4, radius: 9.5 },
  neon: { a: 0xff1f8f, b: 0x25dcff, flame: 0.25, radius: 7.2 }
};
const _z = new THREE.Vector3(0, 0, 1), _y = new THREE.Vector3(0, 1, 0);

function frameQuaternion(route, s, leg) {
  const f = route.vec(route.fwd, s, new THREE.Vector3(), leg).normalize();
  const u = route.vec(route.up, s, new THREE.Vector3(), leg).normalize();
  const r = new THREE.Vector3().crossVectors(f, u).normalize();
  u.crossVectors(r, f);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, f.clone().negate()));
}

function createGates(scene, route) {
  const list = route.marks.filter((m) => m.type === 'gate').map((m) => ({ s: m.s, style: m.style }));
  // Free flight is marked out by hoops
  for (const m of route.marks) if (m.type === 'air' && m.hoops) for (let k = 1; k <= m.hoops; k++) list.push({ s: m.s + m.len * k / (m.hoops + 1), style: m.style || 'fire', scale: m.scale || 1 });
  const pos = [], quat = [], info = [], a = [], b = [];
  list.forEach((g, i) => {
    const leg = route.legAt(g.s), style = STYLES[g.style];
    const p = route.position(g.s, new THREE.Vector3(), leg), q = frameQuaternion(route, g.s, leg);
    pos.push(p.x, p.y, p.z, style.radius * (g.scale || 1));
    quat.push(q.x, q.y, q.z, q.w);
    info.push(g.s, style.flame, i * 7.13);
    a.push(...new THREE.Color(style.a).toArray());
    b.push(...new THREE.Color(style.b).toArray());
  });
  const arrays = { iPos: [4, pos], iQuat: [4, quat], iInfo: [3, info], iA: [3, a], iB: [3, b] };
  const iPos = attr('iPos', 'vec4'), iQuat = attr('iQuat', 'vec4'), iInfo = attr('iInfo', 'vec3');
  const energy = varying(attr('iA', 'vec3')), accent = varying(attr('iB', 'vec3'));
  const seed = varying(iInfo.z), flame = varying(iInfo.y);
  // Metres since the train went through: the ring is blown outwards and fades
  const past = varying(ride.s.sub(iInfo.x));
  const burst = smoothstep(0, 70, iInfo.x.sub(ride.s).negate());
  const alive = float(1).sub(smoothstep(10, 75, past)).mul(step(past, 80));
  // Rings that are used up, or belong to another leg (another time, on the same streets), shrink to nothing
  const here = step(ride.leg.x, iInfo.x).mul(step(iInfo.x, ride.leg.y)).mul(step(ride.s.sub(iInfo.x), 80));
  const place = (p, grow) => rotateByQuat(iQuat, p.mul(iPos.w).mul(here).mul(float(1).add(burst.mul(grow)))).add(iPos.xyz);

  const ringMat = glowMaterial({ additive: false });
  ringMat.positionNode = place(positionGeometry, 0.25);
  const angle = varying(atan(positionGeometry.y, positionGeometry.x).div(6.28318).add(0.5));
  ringMat.colorNode = Fn(() => {
    const run = pow(fract(angle.mul(3).add(ride.clock.mul(0.9)).add(seed)), 3);
    const near = exp(abs(past).mul(-0.02));
    return glow4(mix(energy, accent, run).mul(float(1.2).add(run.mul(4)).add(near.mul(3)).add(ride.beat)).mul(alive.mul(0.98).add(0.02)));
  })();
  const ring = instanced(new THREE.TorusGeometry(1, 0.035, 8, 72), ringMat, list.length, arrays);

  const discMat = glowMaterial({ side: THREE.DoubleSide });
  discMat.positionNode = place(positionGeometry.mul(vec3(1.75, 1.75, 1)), 1.1);
  const local = varying(positionGeometry.xy.mul(1.75));
  discMat.colorNode = Fn(() => {
    const r = length(local).toVar();
    const dir = local.div(max(r, 0.001));
    // Flames lick outwards: noise that scrolls along the radius, fed by the ring
    const t = ride.clock.mul(1.6);
    const n = noise3(vec3(dir.mul(3.2), r.mul(2.6).sub(t.mul(1.4)).add(seed))).mul(0.65)
      .add(noise3(vec3(dir.mul(7.5), r.mul(6).sub(t.mul(2.6)).add(seed))).mul(0.35)).toVar();
    const out = r.sub(1).toVar();
    const tongue = smoothstep(n.mul(0.85).mul(flame), 0, out).mul(smoothstep(-0.05, 0.02, out));
    const inner = exp(max(out.negate(), 0).mul(-9)).mul(step(out, 0));
    const membrane = ridge(noise2(local.mul(3).add(t.mul(0.3))), 9).mul(smoothstep(1, 0.4, r)).mul(0.05);
    const wave = exp(abs(r.sub(fract(ride.clock.mul(0.7).add(seed)).mul(1.1))).mul(-26)).mul(0.22).mul(step(r, 1));
    const c = mix(energy, accent, smoothstep(0.5, 0.95, n)).mul(tongue.mul(2.4)).add(energy.mul(inner.mul(0.9))).add(accent.mul(membrane.add(wave)));
    return glow4(c.mul(alive).mul(smoothstep(1.75, 1.35, r)));
  })();
  const disc = instanced(new THREE.PlaneGeometry(2, 2), discMat, list.length, arrays);

  const group = new THREE.Group();
  group.name = 'RideGates';
  group.add(ring, disc);
  scene.add(group);
  return { group, count: list.length };
}

/** Walls of crystal across the avenue. Every shard knows where it stood; once hit, the shader throws it. */
function createCrystals(scene, route) {
  const walls = route.marks.filter((m) => m.type === 'crystal');
  const HALF = 14.5, HEIGHT = 34;
  const pos = [], size = [], info = [];
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  let n = 0;
  const base = new THREE.Vector3();
  walls.forEach((w, k) => {
    route.position(w.s, base);
    for (let i = 0; i < 300; i++, n++) {
      // Big spears rooted at the edges and the ground, small ones filling the middle
      const u = rnd(n) * 2 - 1, v = rnd(n + 0.37);
      const y = v * HEIGHT, big = Math.max(Math.abs(u) ** 1.5, 1 - v * 1.6);
      const wide = 0.5 + big * 1.5 + rnd(n + 0.71) * 0.6, tall = wide * (1.7 + rnd(n + 0.13) * 2.4);
      pos.push(base.x + u * HALF, y, base.z + (rnd(n + 0.53) - 0.5) * 5);
      size.push(wide, tall, (rnd(n + 0.91) - 0.5) * 1.3 + u * 0.55);
      info.push(k, rnd(n + 0.17), w.s, base.y);
    }
  });
  const hits = uniformArray(walls.map(() => new THREE.Vector4(-1, 0, 0, 0)), 'vec4'); // seconds since the hit (-1: whole), speed
  const iPos = attr('iPos', 'vec3'), iSize = attr('iSize', 'vec3'), iInfo = attr('iInfo', 'vec4');
  const hit = hits.element(int(iInfo.x));
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.06 });
  const rndA = iInfo.y, rndB = hash1(iInfo.y.mul(913).add(3)), rndC = hash1(iInfo.y.mul(517).add(9));
  m.positionNode = Fn(() => {
    const t = max(hit.x, 0).toVar();
    const spin = t.mul(rndB.mul(9).add(3)).toVar();
    const lean = iSize.z.mul(0.5);
    const p = positionGeometry.mul(vec3(iSize.x, iSize.y, iSize.x)).toVar();
    // lean in the wall's plane, then tumble once loose
    const c = lean.add(spin), cs = c.cos(), sn = c.sin();
    p.assign(vec3(p.x.mul(cs).sub(p.y.mul(sn)), p.x.mul(sn).add(p.y.mul(cs)), p.z));
    const d = spin.mul(0.7), cd = d.cos(), sd = d.sin();
    p.assign(vec3(p.x, p.y.mul(cd).sub(p.z.mul(sd)), p.y.mul(sd).add(p.z.mul(cd))));
    // blown away from the hole the train makes, forward with it, then gravity
    const from = vec2(iPos.x.sub(-584), iPos.y.sub(iInfo.w)).toVar();
    const away = from.div(max(length(from), 0.6));
    const force = float(46).div(length(from).mul(0.22).add(1)).mul(rndA.mul(0.8).add(0.6));
    const v = vec3(away.x.mul(force), away.y.mul(force).add(rndC.mul(12)), hit.y.negate().mul(rndB.mul(0.75).add(0.25)));
    const drag = float(1).sub(exp(t.mul(-1.4))).div(1.4);
    const shrink = float(1).sub(smoothstep(1.2, 3.2, t));
    return p.mul(shrink).add(iPos).add(v.mul(drag)).add(vec3(0, t.mul(t).mul(-7), 0));
  })();
  m.normalNode = normalFlat;
  const seed = varying(rndA), tip = varying(positionGeometry.y), loose = varying(step(0, hit.x));
  const view = normalize(positionWorld.sub(cameraPosition));
  m.colorNode = Fn(() => glow4(mix(vec3(0.05, 0.16, 0.3), vec3(0.3, 0.12, 0.42), seed)))();
  m.emissiveNode = Fn(() => {
    // Light caught inside: a fake internal reflection split into colours, plus the sky mirrored on the faces
    const nrm = normalFlat;
    const facing = abs(dot(nrm, normalize(positionView)));
    const rim = pow(float(1).sub(facing), 3);
    const inside = noise3(positionWorld.mul(0.9).add(view.mul(3)).add(nrm.mul(2.5)));
    const split = spectrum(inside.mul(1.6).add(facing).add(seed));
    const glint = pow(inside, 7).mul(9);
    const pulse = sin(ride.clock.mul(4).sub(positionWorld.y.mul(0.3))).mul(0.5).add(0.5);
    const sky = mix(cityUniforms.uSkyHorizonColor, cityUniforms.uSkyTopColor, clamp(reflect(view, nrm).y, 0, 1));
    const core = mix(vec3(0.05, 0.75, 1.0), vec3(0.85, 0.2, 1.0), seed);
    return core.mul(float(0.16).add(pulse.mul(0.18)).add(rim.mul(1.5))).add(split.mul(glint.add(rim.mul(0.6)))).add(sky.mul(rim.mul(0.6).add(0.08)))
      .add(core.mul(loose).mul(1.6)).mul(tip.mul(0.25).add(0.85));
  })();
  const crystal = new THREE.CylinderGeometry(0.02, 0.52, 1.1, 6, 2);
  { // a bipyramid: the lower ring pulled in, the middle one out
    const p = crystal.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), r = Math.hypot(p.getX(i), p.getZ(i)) || 1, wide = y > 0.5 ? 0.04 : y < -0.5 ? 0.3 : 0.5;
      if (r !== 1 || y !== 0) { p.setX(i, p.getX(i) / r * wide); p.setZ(i, p.getZ(i) / r * wide); }
    }
  }
  const mesh = instanced(crystal, m, n, { iPos: [3, pos], iSize: [3, size], iInfo: [4, info] });
  mesh.name = 'RideCrystals';
  scene.add(mesh);

  return {
    mesh,
    walls,
    /** `s`: distance ridden; time runs on the ride's clock */
    update(s, dt, speed) {
      walls.forEach((w, i) => {
        const h = hits.array[i];
        if (s < w.s - 4) h.x = -1;
        else if (h.x < 0) { h.x = 0.001; h.y = Math.min(speed * 0.8, 60); } else h.x = Math.min(h.x + dt, 9);
      });
    }
  };
}

export { createGates, createCrystals, frameQuaternion, STYLES };
