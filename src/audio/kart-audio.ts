import { barrierImpactSeverity } from '../simulation/kart-world';
import type { SessionSnapshot } from '../simulation/types';

export interface KartAudioState {
  status: 'Off' | 'Running' | 'Muted' | 'Paused' | 'Unavailable' | 'Closed';
  volume: number;
  outputLevel: number;
}

export interface KartAudio {
  toggle(): Promise<void>;
  setVolume(volume: number): void;
  setActive(active: boolean): void;
  reset(): void;
  update(snapshot: SessionSnapshot, active: boolean): void;
  getState(): KartAudioState;
  dispose(): void;
}

const PREFERENCE_KEY = 'apex-bite:audio-settings';

/** One lazy Web Audio graph per page. Updates/reset/contacts never create nodes. */
export function createKartAudio(): KartAudio {
  let volume = 0.35;
  let muted = false;
  try {
    const stored = JSON.parse(localStorage.getItem(PREFERENCE_KEY) ?? 'null');
    if (stored && typeof stored.volume === 'number' && Number.isFinite(stored.volume)) {
      volume = Math.max(0, Math.min(1, stored.volume));
      muted = stored.muted === true;
    }
  } catch { /* Optional preferences must not prevent driving. */ }

  let context: AudioContext | null = null;
  let active = true;
  let unavailable = false;
  let disposed = false;
  let suspensionTimer: ReturnType<typeof setTimeout> | null = null;
  let transitionPending = false;
  let lastTick: number | null = null;
  let lastContactCount: number | null = null;
  let lastSpeed = 0;
  let hasPreviousPos = false;
  let previousPosX = 0;
  let previousPosZ = 0;
  let previousMode: string | null = null;
  let graph: ReturnType<typeof buildGraph> | null = null;

  function savePreference(): void {
    try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify({ volume, muted })); }
    catch { /* Keep the active setting when storage is unavailable. */ }
  }

  function createWarehouseImpulseResponse(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.round(sampleRate * 0.85));
    const ir = ctx.createBuffer(2, length, sampleRate);
    const tapsMs = [12.5, 17.8, 23.4, 29.1, 36.7, 44.2, 53.6, 63.8];

    for (let ch = 0; ch < 2; ch++) {
      const channel = ir.getChannelData(ch);
      for (let t = 0; t < tapsMs.length; t++) {
        const offsetMs = tapsMs[t] + (ch === 1 ? (t % 2 === 0 ? 1.1 : -0.9) : 0);
        const index = Math.min(length - 1, Math.max(0, Math.round((offsetMs / 1000) * sampleRate)));
        const polarity = (t + ch) % 2 === 0 ? 1 : -1;
        channel[index] += polarity * (0.48 * Math.pow(0.8, t));
      }
      let seed = (19026 + ch * 7919) >>> 0;
      let lowpass = 0;
      const tailStart = Math.round(0.014 * sampleRate);
      for (let i = tailStart; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = (seed / 4294967296) * 2 - 1;
        const tSec = i / sampleRate;
        const damping = Math.max(0.14, 0.36 - tSec * 0.22);
        lowpass += damping * (white - lowpass);
        const onset = Math.min(1, (i - tailStart) / (0.018 * sampleRate));
        const decay = Math.exp(-tSec * 5.6);
        channel[i] += lowpass * onset * decay * 0.28;
      }
    }
    return ir;
  }

  function buildGraph(ctx: AudioContext) {
    const master = ctx.createGain();
    master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.knee.value = 6; limiter.ratio.value = 8;
    limiter.attack.value = 0.003; limiter.release.value = 0.12;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    master.connect(limiter); limiter.connect(analyser); analyser.connect(ctx.destination);
    const nodes: AudioNode[] = [master, limiter, analyser];
    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [];

    const dryBus = ctx.createGain();
    dryBus.gain.value = 0.92;
    dryBus.connect(master);
    nodes.push(dryBus);

    let wetSend: GainNode | null = null;
    if (typeof ctx.createConvolver === 'function') {
      wetSend = ctx.createGain();
      wetSend.gain.value = 1;
      const convolver = ctx.createConvolver();
      convolver.buffer = createWarehouseImpulseResponse(ctx);
      const wetLowpass = ctx.createBiquadFilter();
      wetLowpass.type = 'lowpass';
      wetLowpass.frequency.value = 3000;
      wetLowpass.Q.value = 0.7;
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.21;
      wetSend.connect(convolver);
      convolver.connect(wetLowpass);
      wetLowpass.connect(wetGain);
      wetGain.connect(master);
      nodes.push(wetSend, convolver, wetLowpass, wetGain);
    }

    function connectMix(node: AudioNode): void {
      node.connect(dryBus);
      if (wetSend) node.connect(wetSend);
    }

    function tone(type: OscillatorType, frequency: number) {
      const oscillator = ctx.createOscillator();
      oscillator.type = type; oscillator.frequency.value = frequency;
      const gain = ctx.createGain(); gain.gain.value = 0;
      oscillator.connect(gain); connectMix(gain); oscillator.start();
      nodes.push(oscillator, gain); sources.push(oscillator);
      return { oscillator, gain };
    }
    const motor = tone('sine', 90);
    const motorHarmonic = tone('triangle', 240);
    const motorWhine = tone('sine', 780);
    const regen = tone('sine', 380);
    const tireSqueal = tone('sine', 1100);
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let seed = 19026;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    function filteredNoise(type: BiquadFilterType, frequency: number, q: number) {
      const source = ctx.createBufferSource(); source.buffer = noise; source.loop = true;
      const filter = ctx.createBiquadFilter(); filter.type = type;
      filter.frequency.value = frequency; filter.Q.value = q;
      const gain = ctx.createGain(); gain.gain.value = 0;
      source.connect(filter); filter.connect(gain); connectMix(gain); source.start();
      nodes.push(source, filter, gain); sources.push(source);
      return { filter, gain };
    }
    const belt = filteredNoise('bandpass', 340, 1.4);
    const brakeHiss = filteredNoise('bandpass', 3400, 1.3);
    const tireLow = filteredNoise('bandpass', 280, 0.8);
    const tireMid = filteredNoise('bandpass', 1450, 0.75);
    const tireLfo = ctx.createOscillator();
    tireLfo.type = 'sine';
    tireLfo.frequency.value = 17;
    const tireLfoGain = ctx.createGain();
    tireLfoGain.gain.value = 0;
    tireLfo.connect(tireLfoGain);
    tireLfoGain.connect(tireMid.gain.gain);
    tireLfo.start();
    nodes.push(tireLfo, tireLfoGain);
    sources.push(tireLfo);
    const barrierRub = filteredNoise('bandpass', 320, 1.8);
    const impactBody = tone('sine', 155);
    const impact = filteredNoise('bandpass', 260, 1.2);
    return { master, analyser, samples: new Float32Array(512), motor, motorHarmonic,
      motorWhine, regen, belt, brakeHiss, tireLow, tireMid, tireLfoGain, tireSqueal,
      barrierRub, impactBody, impact, nodes, sources };
  }

  function fade(parameter: AudioParam, value: number, seconds = 0.04): void {
    if (context) parameter.setTargetAtTime(value, context.currentTime, seconds);
  }

  function silenceImpacts(now: number): void {
    if (!graph) return;
    for (const gain of [graph.impact.gain.gain, graph.impactBody.gain.gain]) {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(0, now);
    }
  }

  function scheduleImpactEnvelope(param: AudioParam, now: number, peak: number, decaySeconds: number): void {
    param.cancelScheduledValues(now);
    param.setValueAtTime(0, now);
    param.linearRampToValueAtTime(peak, now + 0.005);
    param.exponentialRampToValueAtTime(0.0001, now + decaySeconds);
    param.setValueAtTime(0, now + decaySeconds + 0.02);
  }

  function cancelSuspension(): void {
    if (suspensionTimer !== null) clearTimeout(suspensionTimer);
    suspensionTimer = null;
  }

  function reconcilePlayback(): void {
    if (!context || !graph || disposed) return;
    cancelSuspension();
    const shouldRun = active && !muted && volume > 0;
    fade(graph.master.gain, shouldRun ? volume : 0, 0.015);
    if (!shouldRun) {
      silenceImpacts(context.currentTime);
      // One bounded timer permits the master fade to finish before suspension.
      suspensionTimer = setTimeout(() => {
        suspensionTimer = null;
        if (context?.state === 'running') {
          void context.suspend().then(() => {
            if (context && active && !muted && volume > 0 && !disposed) return context.resume();
          }).catch(() => {});
        }
      }, 65);
    } else if (context.state === 'suspended' && !transitionPending) {
      transitionPending = true;
      void context.resume().catch(() => {}).finally(() => { transitionPending = false; });
    }
  }

  async function toggle(): Promise<void> {
    if (disposed) return;
    try {
      unavailable = false;
      if (!context) {
        if (typeof AudioContext === 'undefined') { unavailable = true; return; }
        context = new AudioContext({ latencyHint: 'interactive' });
        graph = buildGraph(context);
        muted = false;
      } else if (muted || context.state !== 'running') {
        muted = false;
      } else {
        muted = true;
      }
      if (!muted && active && volume > 0) await context.resume();
      savePreference(); reconcilePlayback();
    } catch {
      unavailable = true;
      if (context) void context.close().catch(() => {});
      context = null; graph = null;
    }
  }

  function setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    volume = Math.max(0, Math.min(1, value));
    savePreference(); reconcilePlayback();
  }

  function setActive(value: boolean): void {
    if (active === value) return;
    active = value; reconcilePlayback();
  }

  function update(snapshot: SessionSnapshot, isActive: boolean): void {
    setActive(isActive && !(snapshot.mode === 'Time Trial' && snapshot.timeTrial.status === 'Finished'));
    const kart = snapshot.kart;
    const speedMps = Math.abs(kart.speedMps);
    const freshTick = lastTick !== null && snapshot.tick > lastTick;
    const teleported = hasPreviousPos &&
      Math.hypot(kart.position.x - previousPosX, kart.position.z - previousPosZ) > 3;
    const reset = teleported || (previousMode !== null && previousMode !== snapshot.mode) ||
      (lastTick !== null && snapshot.tick < lastTick);
    const newImpact = lastContactCount !== null && kart.barrierContactCount > lastContactCount;
    if (context && graph && !disposed && active && !muted && volume > 0 && context.state === 'running') {
      const speed = Math.min(1, Math.max(0, speedMps / 12.5));
      const load = Math.max(0, Math.min(1, kart.driveDirection === 'Reverse' ? kart.brakeInput : kart.throttleInput));
      const rolling = speed > 0.015 ? Math.sqrt(speed) : 0;
      const brake = Math.max(0, Math.min(1, kart.brakeInput));
      fade(graph.motor.oscillator.frequency, 85 + speedMps * 31);
      fade(graph.motor.gain.gain, rolling * (0.032 + load * 0.08));
      fade(graph.motorHarmonic.oscillator.frequency, 230 + speedMps * 84);
      fade(graph.motorHarmonic.gain.gain, rolling * (0.008 + load * 0.018));
      fade(graph.motorWhine.oscillator.frequency, 780 + speedMps * 148);
      fade(graph.motorWhine.gain.gain, rolling * (0.0035 + load * 0.0075));
      fade(graph.belt.filter.frequency, 340 + speedMps * 46);
      fade(graph.belt.gain.gain, rolling * (0.007 + load * 0.016));

      const isRegen = kart.driveDirection === 'Forward' && speedMps > 1.8 && kart.throttleInput < 0.08;
      const coastFactor = isRegen
        ? Math.min(1, (0.08 - kart.throttleInput) / 0.08) * Math.min(1, (speedMps - 1.8) / 4)
        : 0;
      const regenBoost = isRegen && (brake > 0.05 || kart.forwardAccelMps2 < -1.0)
        ? 0.008 + brake * 0.014 + Math.min(1, Math.max(0, -kart.forwardAccelMps2) / 12) * 0.008
        : 0;
      fade(graph.regen.oscillator.frequency, Math.max(120, 260 + speedMps * 52));
      fade(graph.regen.gain.gain, isRegen ? rolling * (coastFactor * 0.012 + regenBoost) : 0);

      fade(graph.brakeHiss.filter.frequency, 3400 + speed * 450);
      fade(graph.brakeHiss.gain.gain, rolling * brake * 0.028);

      const gripUse = Math.max(0, Math.min(1, Math.max(kart.slipRatio, kart.axleScrub)));
      const scrub = Math.max(0, Math.min(1, kart.axleScrub));
      const normalSeverity = barrierImpactSeverity(kart.barrierImpactSpeedMps);
      const barrierRubAmount = kart.barrierContact ? Math.min(1, 0.3 + normalSeverity * 0.7) : 0;
      fade(graph.tireLow.filter.frequency, 280 + speed * 260);
      fade(graph.tireLow.gain.gain, rolling * (0.008 + scrub * 0.022 + Math.max(0, gripUse - 0.2) * 0.03 + barrierRubAmount * 0.015));
      const tireMidGain = rolling * (0.004 + Math.max(0, gripUse - 0.25) * 0.085 + scrub * 0.025 + barrierRubAmount * 0.03);
      fade(graph.tireMid.filter.frequency, 1450 + speed * 850 + gripUse * 650 - barrierRubAmount * 200);
      fade(graph.tireMid.gain.gain, tireMidGain);
      fade(graph.tireLfoGain.gain, tireMidGain * 0.28);
      fade(graph.tireSqueal.oscillator.frequency, 1050 + gripUse * 360 + speed * 160);
      fade(graph.tireSqueal.gain.gain, rolling * Math.max(0, gripUse - 0.5) * 0.032);

      const wallRubActive = kart.barrierContact && speedMps > 0.4;
      fade(graph.barrierRub.filter.frequency, 300 + Math.min(1, speedMps / 12) * 140 + normalSeverity * 90);
      fade(graph.barrierRub.gain.gain, wallRubActive ? Math.min(1, speedMps / 8) * (0.02 + normalSeverity * 0.065) : 0);

      if (reset) {
        silenceImpacts(context.currentTime);
      } else if (newImpact && freshTick && active && !muted && volume > 0) {
        const intensity = Math.max(0.12, Math.min(1,
          normalSeverity + (lastSpeed - speedMps) / 5 + Math.max(0, -kart.forwardAccelMps2) / 55));
        const now = context.currentTime;
        graph.impactBody.oscillator.frequency.cancelScheduledValues(now);
        graph.impactBody.oscillator.frequency.setValueAtTime(155 + intensity * 25, now);
        graph.impactBody.oscillator.frequency.exponentialRampToValueAtTime(62, now + 0.11 + intensity * 0.06);

        scheduleImpactEnvelope(graph.impactBody.gain.gain, now, 0.05 + intensity * 0.22, 0.14 + intensity * 0.1);
        scheduleImpactEnvelope(graph.impact.gain.gain, now, 0.035 + intensity * 0.18, 0.11 + intensity * 0.1);
      }
    }
    // Observe even while silent, so activation/focus/reset cannot replay an old impact.
    lastTick = snapshot.tick; lastContactCount = kart.barrierContactCount;
    lastSpeed = speedMps; hasPreviousPos = true; previousPosX = kart.position.x; previousPosZ = kart.position.z; previousMode = snapshot.mode;
  }

  function getState(): KartAudioState {
    const status: KartAudioState['status'] = disposed ? 'Closed' : unavailable ? 'Unavailable' :
      !context ? 'Off' : muted || volume === 0 ? 'Muted' : !active || context.state !== 'running' ? 'Paused' : 'Running';
    let outputLevel = 0;
    if (status === 'Running' && graph) {
      graph.analyser.getFloatTimeDomainData(graph.samples);
      outputLevel = Math.sqrt(graph.samples.reduce((sum, sample) => sum + sample * sample, 0) / graph.samples.length);
    }
    return { status, volume, outputLevel };
  }

  function reset(): void {
    lastTick = null; lastContactCount = null; lastSpeed = 0;
    hasPreviousPos = false; previousPosX = 0; previousPosZ = 0; previousMode = null;
    if (context && graph) {
      silenceImpacts(context.currentTime);
      for (const gain of [
        graph.motor.gain, graph.motorHarmonic.gain, graph.motorWhine.gain, graph.regen.gain,
        graph.belt.gain, graph.brakeHiss.gain, graph.tireLow.gain, graph.tireMid.gain,
        graph.tireLfoGain, graph.tireSqueal.gain, graph.barrierRub.gain,
      ]) {
        fade(gain.gain, 0, 0.01);
      }
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true; cancelSuspension();
    if (graph) {
      graph.sources.forEach((source) => source.stop());
      graph.nodes.forEach((node) => node.disconnect());
    }
    if (context) void context.close().catch(() => {});
    graph = null; context = null;
  }

  return { toggle, setVolume, setActive, update, getState, reset, dispose };
}
