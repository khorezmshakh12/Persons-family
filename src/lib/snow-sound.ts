/**
 * The soft hush of falling snow, made in the browser (no audio file): a wide,
 * low brown-noise bed under a faint high hiss, breathing slowly like a gentle
 * wind. Browsers only allow sound after a click or key press, so `unlock()`
 * must be called from one; until then `start()` is silent.
 */
const VOLUME = 0.12;

function noiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    // Cross-fade the loop seam so the bed never clicks.
    const fade = Math.floor(ctx.sampleRate * 0.25);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      d[i] = d[i]! * k + d[len - fade + i]! * (1 - k);
    }
  }
  return buf;
}

export type SnowSound = { unlock(): void; start(): void; stop(): void; dispose(): void };

export function createSnowSound(): SnowSound {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let playing = false;
  let suspendTimer: ReturnType<typeof setTimeout> | undefined;

  const build = (c: AudioContext) => {
    master = c.createGain();
    master.gain.value = 0;
    const swell = c.createGain();
    swell.gain.value = 0.75;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoDepth = c.createGain();
    lfoDepth.gain.value = 0.25;
    lfo.connect(lfoDepth).connect(swell.gain);

    const bed = c.createBufferSource();
    bed.buffer = noiseBuffer(c, 6, true);
    bed.loop = true;
    const low = c.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 650;
    low.Q.value = 0.5;
    bed.connect(low).connect(swell);

    const hiss = c.createBufferSource();
    hiss.buffer = noiseBuffer(c, 4, false);
    hiss.loop = true;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7000;
    const hissGain = c.createGain();
    hissGain.gain.value = 0.12;
    hiss.connect(hp).connect(lp).connect(hissGain).connect(swell);

    swell.connect(master).connect(c.destination);
    bed.start();
    hiss.start();
    lfo.start();
  };

  return {
    unlock() {
      if (ctx) return;
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        build(ctx);
        if (!playing) void ctx.suspend();
      } catch {
        ctx = null;
      }
    },
    start() {
      playing = true;
      if (!ctx || !master) return;
      clearTimeout(suspendTimer);
      void ctx.resume();
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(VOLUME, ctx.currentTime, 1.6);
    },
    stop() {
      playing = false;
      if (!ctx || !master) return;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      const c = ctx;
      clearTimeout(suspendTimer);
      suspendTimer = setTimeout(() => {
        if (!playing) void c.suspend();
      }, 1500);
    },
    dispose() {
      clearTimeout(suspendTimer);
      void ctx?.close();
      ctx = null;
      master = null;
    },
  };
}
