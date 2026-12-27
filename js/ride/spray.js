import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3, vec4, mix, sin, cos, exp, max, varying, uniform, positionGeometry, cameraViewMatrix,
  cameraProjectionMatrix, fract, dot, smoothstep, step, abs, length
} from 'three/tsl';
import { ride, attr, instanced, glowMaterial, noise3, spectrum, glow4 } from './shading.js';

// Water, sparks and vapour thrown up by the train. Every particle's path is worked out in the vertex shader from its
// age, so thousands of them cost no work on the CPU.

const billboard = (world, size, stretch = null) => Fn(() => {
  const view = cameraViewMatrix.mul(vec4(world, 1)).toVar();
  view.xy.addAssign((stretch ?? positionGeometry.xy).mul(size));
  return cameraProjectionMatrix.mul(view);
})();
const softDot = (p, k = 3.4) => exp(dot(p, p).mul(-k)).sub(Math.exp(-k)).max(0);

function randoms(count, size) {
  const a = new Float32Array(count * size);
  let seed = 991;
  for (let i = 0; i < a.length; i++) { seed = (seed * 16807) % 2147483647; a[i] = seed / 2147483647; }
  return a;
}

function createSpray(scene) {
  const group = new THREE.Group();
  group.name = 'RideSpray';
  const quad = new THREE.PlaneGeometry(2, 2);
  const r = attr('iRnd', 'vec4');

  // 1. Two sheets of water peeling off the train
  const wake = uniform(0), waterY = uniform(1.24);
  {
    const LIFE = 1.5, count = 1100;
    const m = glowMaterial();
    m.blending = THREE.NormalBlending;
    const age = fract(ride.clock.div(LIFE).add(r.x)).mul(LIFE).toVar();
    const side = step(0.5, r.y).mul(2).sub(1);
    const k = fract(r.y.mul(2));
    const out = side.mul(age.mul(k.mul(17).add(5)).add(1));
    const lift = age.mul(r.z.mul(13).add(5)).sub(age.mul(age).mul(7.5));
    // born along the train's length, left behind as it moves on
    const world = ride.pos.sub(ride.fwd.mul(age.mul(ride.speed).mul(0.82).add(r.w.mul(16)).sub(5))).add(ride.right.mul(out)).toVar();
    const at = vec3(world.x, waterY.add(max(lift, 0)).add(0.2), world.z);
    m.vertexNode = billboard(at, age.mul(1.6).add(0.32).mul(r.w.mul(0.8).add(0.6)).mul(smoothstep(0, 0.02, wake)));
    const life = varying(age.div(LIFE)), local = varying(positionGeometry.xy), rnd = varying(r.z), up = varying(lift);
    m.colorNode = Fn(() => {
      const n = noise3(vec3(local.mul(2.2), rnd.mul(60).add(life.mul(3))));
      const mist = softDot(local, 2.6).mul(smoothstep(0.2, 0.75, n.add(softDot(local).mul(0.35))));
      const rainbow = spectrum(rnd.add(life)).mul(0.25);
      return vec4(mix(vec3(0.75, 0.9, 1), vec3(1), n).add(rainbow).mul(1.05), mist.mul(smoothstep(1, 0.35, life)).mul(smoothstep(-1, 0.4, up)).mul(wake).mul(0.62));
    })();
    const mesh = instanced(quad, m, count, { iRnd: [4, randoms(count, 4)] });
    mesh.renderOrder = 6;
    group.add(mesh);
  }

  // 2. The crown thrown up where the train hits the water
  const crownAt = uniform(new THREE.Vector3()), crownAge = uniform(99);
  {
    const count = 1300;
    const m = glowMaterial();
    m.blending = THREE.NormalBlending;
    const a = r.x.mul(6.28318), t = crownAge;
    const speed = mix(float(12), float(46), r.y), up = mix(float(66), float(20), r.y).mul(r.z.mul(0.6).add(0.55));
    const drag = float(1).sub(exp(t.mul(-0.75))).div(0.75);
    const y = up.mul(drag).sub(t.mul(t).mul(6.2));
    const world = crownAt.add(vec3(cos(a).mul(speed).mul(drag), max(y, 0), sin(a).mul(speed).mul(drag)));
    m.vertexNode = billboard(world, t.mul(1.7).add(0.7).mul(r.w.mul(1.2).add(0.6)));
    const local = varying(positionGeometry.xy), rnd = varying(r.w), wet = varying(y);
    m.colorNode = Fn(() => {
      const n = noise3(vec3(local.mul(2.4), rnd.mul(70).add(t)));
      const mist = softDot(local, 2.5).mul(smoothstep(0.25, 0.75, n.add(0.15)));
      return vec4(mix(vec3(0.62, 0.82, 1), vec3(1.15), n), mist.mul(smoothstep(4.6, 2, t)).mul(smoothstep(-2, 1.5, wet)).mul(0.7));
    })();
    const mesh = instanced(quad, m, count, { iRnd: [4, randoms(count, 4)] });
    mesh.renderOrder = 6;
    mesh.name = 'crown';
    group.add(mesh);
  }

  // 3. Sparks off the wheels, and the burst when the train lands back on its rails
  const sparks = uniform(0);
  {
    const LIFE = 0.75, count = 420;
    const m = glowMaterial();
    const age = fract(ride.clock.div(LIFE).add(r.x)).mul(LIFE).toVar();
    const side = step(0.5, r.y).mul(2).sub(1), k = fract(r.y.mul(2));
    const world = ride.pos.sub(ride.up.mul(1.2)).sub(ride.fwd.mul(age.mul(ride.speed).mul(r.w.mul(0.45).add(0.5)).add(r.z.mul(14)).sub(4)))
      .add(ride.right.mul(side.mul(age.mul(k.mul(13).add(2)).add(0.9))))
      .add(vec3(0, age.mul(r.w.mul(15).add(2)).sub(age.mul(age).mul(12)), 0));
    m.vertexNode = billboard(world, float(0.13).mul(r.z.mul(1.1).add(0.6)));
    const life = varying(age.div(LIFE)), local = varying(positionGeometry.xy), on = varying(step(r.z, sparks));
    m.colorNode = Fn(() => glow4(mix(vec3(1, 0.95, 0.7), vec3(1, 0.24, 0.03), life).mul(softDot(local)).mul(exp(life.mul(-2.2))).mul(on).mul(9)))();
    group.add(instanced(quad, m, count, { iRnd: [4, randoms(count, 4)] }));
  }

  // 4. Vapour streaks hanging in the air the train flies through: they make speed visible where nothing else is near
  const wind = uniform(0);
  {
    const count = 260, BOX = 90;
    const m = glowMaterial();
    // each streak has a home on a grid in space and wraps round the train as it goes by
    const home = r.xyz.mul(BOX);
    const rel = fract(home.sub(ride.pos).div(BOX)).sub(0.5).mul(BOX);
    const world = ride.pos.add(rel);
    const along = positionGeometry.y.mul(ride.speed.mul(0.05).add(0.6));
    m.vertexNode = Fn(() => {
      const centre = cameraViewMatrix.mul(vec4(world, 1)).xyz.toVar();
      const dir = cameraViewMatrix.mul(vec4(ride.fwd, 0)).xyz.toVar();
      const across = dir.cross(centre).normalize();
      return cameraProjectionMatrix.mul(vec4(centre.add(dir.mul(along)).add(across.mul(positionGeometry.x.mul(0.035))), 1));
    })();
    const local = varying(positionGeometry.xy), edge = varying(smoothstep(BOX * 0.5, BOX * 0.3, length(rel)).mul(smoothstep(4, 9, length(rel))));
    m.colorNode = Fn(() => glow4(vec3(0.7, 0.85, 1).mul(smoothstep(1, 0.2, abs(local.y))).mul(smoothstep(1, 0, abs(local.x))).mul(edge).mul(wind).mul(0.85)))();
    group.add(instanced(quad, m, count, { iRnd: [4, randoms(count, 4)] }));
  }
  scene.add(group);

  return { group, wake, waterY, crownAt, crownAge, sparks, wind };
}

export { createSpray };
