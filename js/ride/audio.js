// Sound, all synthesised: wind and wheels that follow the train, one-shot effects, and a small sequencer whose score
// changes with the course. Nothing is downloaded. The music's beat also drives the lights (beat()).

const BPM = 132;
const STEP = 60 / BPM / 4;
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// Four-bar progressions (root notes, chord tones) and which voices play in each part of the ride
const PROGRESSIONS = {
  day: [[45, [0, 3, 7, 10]], [41, [0, 4, 7, 11]], [48, [0, 4, 7, 9]], [43, [0, 4, 7, 9]]], // Am7 F C G
  night: [[42, [0, 3, 7, 10]], [38, [0, 4, 7, 11]], [45, [0, 4, 7, 11]], [40, [0, 4, 7, 9]]], // F#m D A E
  void: [[40, [0, 3, 7, 10]], [40, [0, 3, 7, 10]], [36, [0, 4, 7, 11]], [36, [0, 4, 7, 11]]]
};
const PARTS = {
  station: { set: 'day', kick: 0, hat: 0.3, bass: 0.4, arp: 0.5, pad: 0.8, lead: 0 },
  drive: { set: 'day', kick: 1, hat: 1, bass: 1, arp: 0.8, pad: 0.5, lead: 0 },
  hang: { set: 'day', kick: 0, hat: 0, bass: 0, arp: 0.5, pad: 1, lead: 0 },
  warp: { set: 'void', kick: 0, hat: 0, bass: 0.7, arp: 1, pad: 1, lead: 0 },
  glide: { set: 'night', kick: 0, hat: 0.25, bass: 0.3, arp: 0.6, pad: 1, lead: 0.4 },
  neon: { set: 'night', kick: 1, hat: 1, bass: 1, arp: 1, pad: 0.45, lead: 0 },
  space: { set: 'night', kick: 0, hat: 0, bass: 0, arp: 0.45, pad: 1, lead: 0.5 },
  finale: { set: 'night', kick: 1, hat: 1, bass: 1, arp: 0.9, pad: 0.8, lead: 1 }
};
const LEAD = [76, 0, 0, 73, 0, 0, 71, 0, 69, 0, 0, 71, 0, 0, 73, 0, 74, 0, 0, 73, 0, 0, 69, 0, 66, 0, 0, 69, 0, 0, 71, 0];

class RideAudio {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.part = 'station';
    this.step = 0;
    this.nextStep = 0;
    this.fallback = 0;
  }

  /** Needs a user gesture in most browsers: called from the start button */
  start(Context = globalThis.AudioContext || globalThis.webkitAudioContext) {
    if (this.ctx || !Context) return;
    try { this.build(new Context({ latencyHint: 'interactive' })); } catch (e) { console.warn('[audio]', e); this.ctx = null; }
  }

  build(ctx) {
    this.ctx = ctx;
    const master = this.master = ctx.createGain();
    master.gain.value = this.enabled ? 0.8 : 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.knee.value = 10; limiter.ratio.value = 12; limiter.attack.value = 0.003; limiter.release.value = 0.2;
    master.connect(limiter).connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.75; this.sfx.connect(master);
    this.music = ctx.createGain(); this.music.gain.value = 0.42;
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 9000;
    this.duck = ctx.createGain();
    this.music.connect(this.tone).connect(this.duck).connect(master);

    // Echo for the synths
    const delay = ctx.createDelay(1), feedback = ctx.createGain(), wet = ctx.createGain();
    delay.delayTime.value = STEP * 3; feedback.gain.value = 0.38; wet.gain.value = 0.3;
    this.echo = ctx.createGain(); this.echo.connect(delay); delay.connect(feedback).connect(delay); delay.connect(wet).connect(this.music);

    const noise = this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = noise.getChannelData(0);
    let seed = 1;
    for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = seed / 1073741823.5 - 1; }

    const loop = (type, frequency, q) => {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noise; src.loop = true; f.type = type; f.frequency.value = frequency; f.Q.value = q; g.gain.value = 0;
      src.connect(f).connect(g).connect(this.sfx); src.start();
      return { f, g };
    };
    this.wind = loop('bandpass', 500, 0.6);
    this.rumble = loop('lowpass', 130, 0.7);
    this.jet = loop('lowpass', 420, 0.5);
    this.water = loop('highpass', 1500, 0.3);
    const hum = ctx.createOscillator(), humFilter = ctx.createBiquadFilter();
    this.humGain = ctx.createGain(); this.hum = hum;
    hum.type = 'sawtooth'; hum.frequency.value = 60; humFilter.type = 'lowpass'; humFilter.frequency.value = 340; this.humGain.gain.value = 0;
    hum.connect(humFilter).connect(this.humGain).connect(this.sfx); hum.start();
    this.nextStep = ctx.currentTime + 0.08;
  }

  setEnabled(on) {
    this.enabled = on;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05);
    if (on) this.ctx.resume?.();
  }

  suspend(on) { if (this.ctx) (on ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }

  burst(type, from, to, seconds, gain, q = 1, when = this.ctx.currentTime, out = this.sfx) {
    const { ctx } = this;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise; src.loop = true; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, when); f.frequency.exponentialRampToValueAtTime(Math.max(20, to), when + seconds);
    g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(gain, when + Math.min(0.02, seconds * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, when + seconds);
    src.connect(f).connect(g).connect(out); src.start(when, Math.random()); src.stop(when + seconds + 0.02);
  }

  note(type, from, to, seconds, gain, when = this.ctx.currentTime, out = this.sfx, attack = 0.005) {
    const { ctx } = this;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, when);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(1, to), when + seconds * 0.9);
    g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(gain, when + attack); g.gain.exponentialRampToValueAtTime(0.0001, when + seconds);
    o.connect(g).connect(out); o.start(when); o.stop(when + seconds + 0.02);
    return o;
  }

  /** One-shots: launch, boom, gate, crystal, splash, tide, portal, beam, trick, pop, finish */
  play(name, power = 1) {
    if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    if (name === 'launch') {
      this.burst('bandpass', 180, 5200, 2.6, 0.5, 0.8);
      this.note('sawtooth', 48, 420, 2.4, 0.13, t, this.sfx, 0.5);
      this.note('sine', 90, 34, 0.9, 0.7);
    } else if (name === 'boom') {
      this.note('sine', 130, 30, 1.1, 0.95 * power);
      this.burst('lowpass', 2400, 80, 0.9, 0.7 * power, 0.7);
    } else if (name === 'gate') {
      this.burst('bandpass', 900, 3600, 0.28, 0.28, 1.4);
      this.note('triangle', 660, 1320, 0.22, 0.1);
    } else if (name === 'crystal') {
      this.burst('highpass', 5200, 2500, 0.8, 0.5, 0.7);
      this.note('sine', 110, 40, 0.5, 0.6);
      for (let i = 0; i < 16; i++) this.note('sine', 1500 + Math.random() * 5200, 1500 + Math.random() * 3000, 0.25 + Math.random() * 0.9, 0.05, t + Math.random() * 0.25);
    } else if (name === 'splash') {
      this.burst('lowpass', 7000, 260, 1.9 * Math.max(0.6, power), 0.75 * power, 0.4);
      this.burst('bandpass', 1500, 500, 1.2, 0.35 * power, 0.7, t + 0.12);
    } else if (name === 'tide') { // a river standing up
      this.burst('lowpass', 90, 2600, 2.6, 0.7, 0.5);
      this.burst('bandpass', 700, 260, 3.4, 0.3, 0.6, t + 0.5);
      this.note('sine', 34, 62, 3, 0.5, t, this.sfx, 0.6);
    } else if (name === 'portal') {
      this.burst('bandpass', 3800, 90, 1.5, 0.55, 2.4);
      this.note('sine', 980, 42, 1.4, 0.3);
      this.note('sawtooth', 220, 38, 1.4, 0.1);
    } else if (name === 'beam') {
      for (let i = 0; i < 5; i++) this.note('sine', 420 + (i % 2) * 180, 640 - (i % 2) * 180, 0.9, 0.12, t + i * 0.8, this.sfx, 0.2);
      this.note('sine', 110, 330, 5.5, 0.16, t, this.sfx, 1.2);
    } else if (name === 'trick') {
      this.burst('bandpass', 500, 2600, 0.5, 0.32, 1.2);
      [0, 4, 7, 12].forEach((n, i) => this.note('square', midi(76 + n), midi(76 + n), 0.16, 0.05, t + i * 0.05));
    } else if (name === 'pop') {
      this.burst('lowpass', 1800, 90, 0.9, 0.24 * power, 0.6);
      this.burst('highpass', 4200, 6500, 0.9, 0.05 * power, 0.6, t + 0.25);
    } else if (name === 'finish') {
      [57, 61, 64, 69, 73, 76, 81].forEach((n, i) => this.note('triangle', midi(n), midi(n), 1.8, 0.1, t + i * 0.09));
    }
  }

  // Queue the sequencer's notes a little ahead of time
  schedule() {
    const { ctx } = this;
    if (this.nextStep < ctx.currentTime - 0.3) this.nextStep = ctx.currentTime + 0.05; // back from a hidden tab
    while (this.nextStep < ctx.currentTime + 0.14) {
      this.playStep(this.step, this.nextStep, PARTS[this.part]);
      this.step = (this.step + 1) % 256;
      this.nextStep += STEP;
    }
  }

  playStep(step, t, part) {
    const chord = PROGRESSIONS[part.set][Math.floor(step / 16) % 4], root = chord[0], tones = chord[1], beat = step % 4;
    if (part.kick && beat === 0) {
      this.note('sine', 150, 42, 0.26, 0.95 * part.kick, t, this.music, 0.002);
      this.burst('highpass', 3000, 3000, 0.02, 0.2, 0.7, t, this.music);
      this.duck.gain.setValueAtTime(0.5, t); this.duck.gain.linearRampToValueAtTime(1, t + 0.2);
    }
    if (part.kick && step % 8 === 4) this.burst('bandpass', 1900, 1300, 0.17, 0.5 * part.kick, 0.8, t, this.music);
    if (part.hat && (beat === 2 || step % 2 === 1)) this.burst('highpass', 8500, 8500, beat === 2 ? 0.08 : 0.03, (beat === 2 ? 0.2 : 0.1) * part.hat, 0.7, t, this.music);
    if (part.bass && beat !== 0) this.voice('sawtooth', midi(root - 12 + (step % 16 === 14 ? 12 : 0)), STEP * 0.95, 0.36 * part.bass, t, 420, this.music);
    if (part.arp) {
      const n = tones[[0, 2, 1, 3, 2, 1, 3, 0][step % 8] % tones.length] + (step % 16 > 7 ? 12 : 0);
      this.voice('square', midi(root + 24 + n), STEP * 1.1, 0.075 * part.arp, t, 2600, this.echo, this.music);
    }
    if (part.pad && step % 16 === 0) for (const n of tones) for (const detune of [-7, 7]) this.pad(midi(root + 12 + n), detune, STEP * 16, 0.05 * part.pad, t);
    if (part.lead) { const n = LEAD[(step >> 1) % LEAD.length]; if (n && step % 2 === 0) this.voice('sawtooth', midi(n), STEP * 5, 0.12 * part.lead, t, 3000, this.echo, this.music); }
  }

  voice(type, frequency, seconds, gain, t, cutoff, ...outs) {
    const { ctx } = this;
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = type; o.frequency.value = frequency; f.type = 'lowpass'; f.Q.value = 5;
    f.frequency.setValueAtTime(cutoff * 2.2, t); f.frequency.exponentialRampToValueAtTime(cutoff * 0.5, t + seconds);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    o.connect(f).connect(g); for (const out of outs) g.connect(out);
    o.start(t); o.stop(t + seconds + 0.02);
  }

  pad(frequency, detune, seconds, gain, t) {
    const { ctx } = this;
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = frequency; o.detune.value = detune; f.type = 'lowpass'; f.frequency.value = 1100;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + seconds * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + seconds * 1.1);
    o.connect(f).connect(g).connect(this.music); o.start(t); o.stop(t + seconds * 1.12);
  }

  /** `speed` m/s; `rail`, `jet`, `water` 0..1; `slow` 1 = normal time */
  update(dt, { speed = 0, rail = 0, jet = 0, water = 0, slow = 1, part = 'drive' } = {}) {
    this.fallback += dt;
    this.part = part;
    if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime, v = Math.min(1, speed / 110), set = (p, x, k = 0.08) => p.setTargetAtTime(x, t, k);
    set(this.wind.g.gain, 0.02 + v * v * 0.42 * slow); set(this.wind.f.frequency, 260 + 1900 * v * slow);
    set(this.rumble.g.gain, rail * (0.05 + v * 0.45)); set(this.rumble.f.frequency, 80 + v * 170);
    set(this.humGain.gain, rail * v * 0.085); set(this.hum.frequency, 46 + 150 * v * slow);
    set(this.jet.g.gain, jet * 0.42); set(this.water.g.gain, water * 0.22);
    set(this.tone.frequency, slow < 0.95 ? 500 + slow * 1400 : 9000, 0.12);
    this.schedule();
  }

  /** 1 on the beat, falling to 0 before the next */
  beat() {
    const running = this.ctx && this.enabled && this.ctx.state === 'running';
    const toNext = this.nextStep - (this.ctx?.currentTime ?? 0) + ((4 - this.step % 4) % 4) * STEP;
    const phase = running ? 1 - toNext / (STEP * 4) : this.fallback / (STEP * 4);
    const x = ((phase % 1) + 1) % 1;
    return Math.exp(-x * 4.2);
  }
}

export { RideAudio, PARTS, BPM };
