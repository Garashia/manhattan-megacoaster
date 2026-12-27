import * as THREE from 'three/webgpu';
import {
  Fn, uniform, uniformArray, renderGroup, attribute, float, vec2, vec3, vec4, fract, floor, dot, mix, sin, cos, abs, pow,
  cross, int, positionView, normalView, normalize, max
} from 'three/tsl';

// What the ride's shaders share: the train's state (one uniform buffer for every material), noise, palettes and the
// quaternion-placed instancing the effects are built on.

const shared = (value) => uniform(value).setGroup(renderGroup);

const ride = {
  s: shared(0), // distance ridden (m)
  leg: shared(new THREE.Vector2(0, 1e6)), // where the leg it is on starts and ends (m)
  clock: shared(0), // seconds, slowed with bullet time
  speed: shared(0), // m/s
  beat: shared(0), // 1 on the music's beat, falling to 0
  thrust: shared(0), // 0..1, rockets lit
  pos: shared(new THREE.Vector3()),
  fwd: shared(new THREE.Vector3(0, 0, -1)),
  up: shared(new THREE.Vector3(0, 1, 0)),
  right: shared(new THREE.Vector3(1, 0, 0))
};

// [energy, accent] of each stretch of the course (course.js THEME)
const THEMES = [
  [0xff5a1c, 0xffd23f], [0xffb300, 0xff3d6e], [0x35e0ff, 0xd45cff], [0x2ff5c0, 0x2f8dff], [0x9b4dff, 0x21e6ff],
  [0x3dffa8, 0xa45cff], [0x8dff3a, 0x24ffd5], [0xff2fa0, 0x1fd8ff], [0x1fb6ff, 0xff4fd0], [0xff7a1a, 0x7fd4ff],
  [0xffc83d, 0xff3f9a]
].map((pair) => pair.map((hex) => new THREE.Color(hex)));
const themeA = uniformArray(THEMES.map((t) => t[0]), 'color');
const themeB = uniformArray(THEMES.map((t) => t[1]), 'color');
const themeColors = (index) => [themeA.element(int(index)), themeB.element(int(index))];

// --- Noise (sine-free hashes, so every GPU draws the same pattern) -------------------------------------------------
const hash1 = Fn(([p]) => {
  const q = fract(p.mul(0.1031)).toVar();
  q.mulAssign(q.add(33.33));
  q.mulAssign(q.add(q));
  return fract(q);
}).setLayout({ name: 'rideHash1', type: 'float', inputs: [{ name: 'p', type: 'float' }] });

const hash2 = Fn(([p]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
}).setLayout({ name: 'rideHash2', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });

const hash3 = Fn(([p]) => {
  const q = fract(p.mul(0.1031)).toVar();
  q.addAssign(dot(q, q.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
}).setLayout({ name: 'rideHash3', type: 'float', inputs: [{ name: 'p', type: 'vec3' }] });

const noise2 = Fn(([p]) => {
  const i = floor(p).toVar(), f = fract(p).toVar();
  const u = f.mul(f).mul(float(3).sub(f.mul(2))).toVar();
  return mix(
    mix(hash2(i), hash2(i.add(vec2(1, 0))), u.x),
    mix(hash2(i.add(vec2(0, 1))), hash2(i.add(vec2(1, 1))), u.x), u.y);
}).setLayout({ name: 'rideNoise2', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });

const noise3 = Fn(([p]) => {
  const i = floor(p).toVar(), f = fract(p).toVar();
  const u = f.mul(f).mul(float(3).sub(f.mul(2))).toVar();
  const layer = (z) => mix(
    mix(hash3(i.add(vec3(0, 0, z))), hash3(i.add(vec3(1, 0, z))), u.x),
    mix(hash3(i.add(vec3(0, 1, z))), hash3(i.add(vec3(1, 1, z))), u.x), u.y);
  return mix(layer(0), layer(1), u.z);
}).setLayout({ name: 'rideNoise3', type: 'float', inputs: [{ name: 'p', type: 'vec3' }] });

const fbm3 = Fn(([p]) => {
  const q = p.toVar();
  const sum = noise3(q).mul(0.5).toVar();
  q.assign(q.mul(2.03).add(vec3(17.1, 3.7, 9.2)));
  sum.addAssign(noise3(q).mul(0.27));
  q.assign(q.mul(2.01).add(vec3(5.3, 11.9, 1.4)));
  sum.addAssign(noise3(q).mul(0.15));
  return sum.div(0.92);
}).setLayout({ name: 'rideFbm3', type: 'float', inputs: [{ name: 'p', type: 'vec3' }] });

// Thin bright filaments where the noise crosses its middle
const ridge = (n, sharpness) => pow(float(1).sub(abs(n.mul(2).sub(1))).max(0), float(sharpness));

// Cosine palette: smooth, saturated, endless
const spectrum = Fn(([t]) => vec3(0.5).add(cos(vec3(t).add(vec3(0.0, 0.33, 0.67)).mul(6.28318)).mul(0.5)))
  .setLayout({ name: 'rideSpectrum', type: 'vec3', inputs: [{ name: 't', type: 'float' }] });

const fresnel = (power) => pow(float(1).sub(abs(dot(normalize(normalView), normalize(positionView.negate())))), float(power));

// --- Instances placed by a quaternion --------------------------------------------------------------------------------
const rotateByQuat = Fn(([q, v]) => {
  const t = cross(q.xyz, v).mul(2).toVar();
  return v.add(t.mul(q.w)).add(cross(q.xyz, t));
}).setLayout({ name: 'rideRotate', type: 'vec3', inputs: [{ name: 'q', type: 'vec4' }, { name: 'v', type: 'vec3' }] });

/** A mesh drawn `count` times, `arrays`: { attributeName: [itemSize, values] }. The material places the instances. */
function instanced(geometry, material, count, arrays) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(geometry.index);
  for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
  for (const [name, [size, values]] of Object.entries(arrays)) {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(values instanceof Float32Array ? values : new Float32Array(values), size));
  }
  g.instanceCount = count;
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; // spread along the whole course: hidden by show.js instead
  return mesh;
}

/** Unlit light: adds to what is behind it, unaffected by fog */
function glowMaterial({ additive = true, side = THREE.FrontSide } = {}) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: additive, depthWrite: !additive, side, fog: false });
  if (additive) m.blending = THREE.AdditiveBlending;
  return m;
}

const rotate2 = (p, a) => { const c = cos(a), s = sin(a); return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c))); };
const attr = (name, type) => attribute(name, type);
const glow4 = (rgb) => vec4(max(rgb, 0), 1);

export {
  ride, THEMES, themeColors, hash1, hash2, hash3, noise2, noise3, fbm3, ridge, spectrum, fresnel, rotateByQuat, instanced,
  glowMaterial, rotate2, attr, glow4, shared
};
