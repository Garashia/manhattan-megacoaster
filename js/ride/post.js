import * as THREE from 'three/webgpu';
import {
  pass, Fn, If, uniform, uniformArray, float, vec2, vec3, vec4, mix, sin, atan, length, smoothstep, abs, fract, floor, exp, max, min, pow,
  screenUV, screenSize, screenCoordinate, interleavedGradientNoise, step, getViewPosition, int
} from 'three/tsl';
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js';
import { createPostProcessing } from '../post-processing.js';
import { ride, THEMES, hash2, noise2, spectrum } from './shading.js';

// The lens. Everything the ride does to the picture as a whole happens in one full-screen shader, before the city's own
// bloom, grading and tone mapping (post-processing.js):
// speed blur that splits into colours, hologram waves that run over the real geometry (rebuilt from the depth buffer),
// speed lines, impact ripples, water drops, portal flashes and the comfort vignette.

const PULSES = 3;

function createRidePost(renderer, scene, camera, { samples = 4, taps = 7, upscale = true, scale = 0.75 } = {}) {
  const scenePass = pass(scene, camera, { samples });
  scenePass.renderTarget.storeMultisampledColorBuffer = false;
  scenePass.setResolutionScale(scale);
  const raw = scenePass.getTextureNode('output'), depth = scenePass.getTextureNode('depth');
  const picture = upscale ? fsr1(raw).getTextureNode() : raw;

  const u = {
    blur: uniform(0), // radial blur at the edge of the picture (fraction of the radius)
    focus: uniform(new THREE.Vector2(0.5, 0.5)), // where the train is heading, on screen
    lines: uniform(0), linesColor: uniform(new THREE.Color(0xffffff)),
    ripple: uniform(0), rippleAge: uniform(9), // impact: seconds since
    drops: uniform(0),
    flash: uniform(0), flashColor: uniform(new THREE.Color(0xffffff)),
    vignette: uniform(0),
    warp: uniform(0), // inside the wormhole: the picture breathes
    projectionInverse: uniform(new THREE.Matrix4()), cameraWorld: uniform(new THREE.Matrix4()),
    pulsesOn: uniform(0)
  };
  const pulseAt = uniformArray(Array.from({ length: PULSES }, () => new THREE.Vector4(0, 0, 0, -1)), 'vec4'); // origin, radius
  const pulseTint = uniformArray(Array.from({ length: PULSES }, () => new THREE.Vector4(1, 1, 1, 0)), 'vec4'); // colour, strength

  const aspect = screenSize.x.div(screenSize.y);
  const linearDepth = (uvNode) => getViewPosition(uvNode, depth.sample(uvNode).r, u.projectionInverse);

  const composed = Fn(() => {
    const p = screenUV.toVar();
    const centred = p.sub(0.5).mul(vec2(aspect, 1)).toVar();

    // Drops running down the lens: a grid of cells, each with a sliding drop that bends what is behind it
    const wet = float(0).toVar();
    If(u.drops.greaterThan(0.01), () => {
      for (const [size, speed, seed] of [[7, 0.22, 1.7], [13, 0.12, 8.3]]) {
        const g = vec2(centred.x.mul(size), centred.y.mul(size * 0.55).sub(ride.clock.mul(speed * size * 0.3))).toVar();
        const id = floor(g).toVar();
        g.y.addAssign(hash2(vec2(id.x, seed)).mul(7));
        id.assign(floor(g));
        const f = fract(g).sub(0.5).toVar(), h = hash2(id.add(seed)).toVar();
        const wobble = sin(f.y.mul(9).add(h.mul(40))).mul(0.06);
        const d = f.sub(vec2(h.sub(0.5).mul(0.5).add(wobble), hash2(id.add(seed * 2.1)).sub(0.5).mul(0.4))).mul(vec2(1, 0.62)).toVar();
        const radius = h.mul(0.2).add(0.07).mul(step(0.42, h)).mul(smoothstep(0, 0.5, u.drops.sub(h.mul(0.5)))).toVar();
        const inside = smoothstep(radius, radius.mul(0.35), length(d)).mul(step(0.01, radius));
        p.subAssign(d.mul(inside).mul(0.55 / size * 2.4));
        wet.assign(max(wet, inside));
      }
    });

    // Impact ripple
    const r = length(centred).toVar();
    const dir = centred.div(max(r, 0.0001)).toVar();
    const front = r.sub(u.rippleAge.mul(1.35)).toVar();
    const ring = exp(front.mul(front).mul(-90)).mul(u.ripple).mul(exp(u.rippleAge.mul(-2.6)));
    p.subAssign(dir.mul(ring).mul(0.05).div(vec2(aspect, 1)));
    // Space bending in the wormhole
    p.addAssign(vec2(sin(centred.y.mul(5).add(ride.clock.mul(1.1))), sin(centred.x.mul(4).sub(ride.clock.mul(0.9)))).mul(u.warp).mul(r).mul(0.012));

    const view = linearDepth(p).toVar();
    // Never blur the car itself: a sharp, steady frame around the rider is what keeps the stomach calm
    const car = smoothstep(4, 9, view.z.negate());
    const toFocus = u.focus.sub(p).toVar();
    const reach = length(toFocus.mul(vec2(aspect, 1))).toVar();
    const amount = u.blur.mul(smoothstep(0.12, 0.95, reach)).mul(car).toVar();
    const jitter = interleavedGradientNoise(screenCoordinate).toVar();
    const color = vec3(0).toVar(), weight = vec3(0).toVar();
    for (let i = 0; i < taps; i++) {
      const t = float(i).add(jitter).div(taps).toVar();
      // near taps carry red, far ones blue: the blur is also the lens's chromatic aberration
      const k = (i + 0.5) / taps;
      const w = vec3(0.35 + Math.max(0, 1 - Math.abs(k - 0.1) * 2.2), 0.35 + Math.max(0, 1 - Math.abs(k - 0.5) * 2.2), 0.35 + Math.max(0, 1 - Math.abs(k - 0.9) * 2.2));
      color.addAssign(min(picture.sample(p.add(toFocus.mul(t.mul(amount)))).rgb, vec3(40)).mul(w));
      weight.addAssign(w);
    }
    color.divAssign(weight);

    // Hologram waves: where the expanding sphere cuts the city, its surfaces light up as a survey grid
    If(u.pulsesOn.greaterThan(0.5).and(view.z.greaterThan(-14000)), () => {
      const world = u.cameraWorld.mul(vec4(view, 1)).xyz.toVar();
      const thin = view.z.negate().mul(0.0026).add(0.05).toVar(); // line width grows with distance, so it never shimmers
      const cell = fract(world.div(4)).sub(0.5).abs();
      const near = max(max(smoothstep(float(0.5).sub(thin.min(0.3)), 0.5, cell.x), smoothstep(float(0.5).sub(thin.min(0.3)), 0.5, cell.y)), smoothstep(float(0.5).sub(thin.min(0.3)), 0.5, cell.z));
      const cell2 = fract(world.div(20)).sub(0.5).abs(), thin2 = thin.mul(0.4).min(0.25);
      const far = max(max(smoothstep(float(0.5).sub(thin2), 0.5, cell2.x), smoothstep(float(0.5).sub(thin2), 0.5, cell2.y)), smoothstep(float(0.5).sub(thin2), 0.5, cell2.z));
      const grid = near.mul(smoothstep(420, 120, view.z.negate())).max(far).toVar();
      for (let i = 0; i < PULSES; i++) {
        const at = pulseAt.element(int(i)), tint = pulseTint.element(int(i));
        const d = length(world.sub(at.xyz)).sub(at.w).toVar();
        const edge = exp(abs(d).negate().div(at.w.mul(0.008).add(5))), tail = exp(min(d, 0).div(at.w.mul(0.06).add(30))).mul(step(d, 0)); // (min: exp overflows far outside the wave)
        const lit = edge.mul(1.5).add(tail.mul(grid.mul(1.35).add(0.05))).add(edge.mul(grid).mul(2));
        color.addAssign(mix(tint.rgb, vec3(1), edge.mul(0.45)).mul(lit).mul(tint.w));
      }
    });

    // Speed lines at the edge, like ink strokes, drawn again a dozen times a second
    If(u.lines.greaterThan(0.01), () => {
      const q = p.sub(u.focus).mul(vec2(aspect, 1));
      const a = atan(q.y, q.x).mul(46), tick = floor(ride.clock.mul(14)).mul(17.3);
      const n = noise2(vec2(a, tick)).mul(0.55).add(noise2(vec2(a.mul(2.7), tick.add(40))).mul(0.45));
      const stroke = smoothstep(0.68, 0.86, n).mul(smoothstep(0.34, 0.95, length(q).add(n.sub(0.5).mul(0.25))));
      color.addAssign(u.linesColor.mul(stroke).mul(u.lines).mul(car));
    });
    color.addAssign(vec3(0.75, 0.9, 1).mul(ring).mul(0.35)).addAssign(vec3(0.7, 0.85, 1).mul(wet).mul(0.035));
    color.addAssign(spectrum(r.mul(1.2).sub(ride.clock.mul(0.2))).mul(u.warp).mul(pow(r, 3)).mul(0.12));
    return vec4(max(color, 0), 1);
  })();

  const grade = createPostProcessing(renderer, composed, vec4(0), float(1));
  const output = Fn(() => {
    const c = grade.outputNode.rgb.toVar();
    const q = screenUV.sub(0.5).mul(vec2(aspect.mul(0.82), 1)), r = length(q);
    // Comfort vignette: closes in with rotation, so the edges of sight have less to spin
    c.mulAssign(float(1).sub(smoothstep(float(0.62).sub(u.vignette.mul(0.36)), float(0.95).sub(u.vignette.mul(0.42)), r).mul(u.vignette).mul(0.93)));
    c.assign(mix(c, u.flashColor.mul(2.4), u.flash));
    c.addAssign(hash2(screenCoordinate.xy.add(fract(ride.clock).mul(100))).sub(0.5).mul(0.006)); // dither: no bands in the night sky
    return vec4(max(c, 0), 1);
  })();

  const pipeline = new THREE.RenderPipeline(renderer, output);
  const pulses = Array.from({ length: PULSES }, () => ({ age: 99, reach: 1, speed: 1, strength: 0 }));
  let next = 0;

  return {
    pipeline, scenePass, grade, u,
    setScale(k) { scenePass.setResolutionScale(k); },
    pulse(origin, theme, { reach = 1100, speed = 330, strength = 1 } = {}) {
      const k = next; next = (next + 1) % PULSES;
      pulses[k] = { age: 0, reach, speed, strength };
      pulseAt.array[k].set(origin.x, origin.y, origin.z, 0);
      const c = THEMES[theme % THEMES.length][0];
      pulseTint.array[k].set(c.r, c.g, c.b, strength);
    },
    clear() { pulses.forEach((p, k) => { p.age = 99; pulseTint.array[k].w = 0; }); u.rippleAge.value = 9; u.flash.value = 0; u.drops.value = 0; },
    update(dt) {
      let on = 0;
      pulses.forEach((p, k) => {
        p.age += dt;
        const radius = p.age * p.speed, left = 1 - radius / p.reach;
        pulseAt.array[k].w = radius;
        pulseTint.array[k].w = left > 0 ? p.strength * Math.min(1, left * 2.2) : 0;
        if (left > 0) on = 1;
      });
      u.pulsesOn.value = on;
      u.rippleAge.value += dt;
      u.projectionInverse.value.copy(camera.projectionMatrixInverse);
      u.cameraWorld.value.copy(camera.matrixWorld);
      grade.update();
    }
  };
}

export { createRidePost };
