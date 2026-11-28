import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKartAudio } from '../src/audio/kart-audio';
import { createSimulationSession } from '../src/simulation/session';

interface ScheduledEvent {
  kind: 'setValue' | 'linearRamp' | 'expRamp' | 'setTarget' | 'cancel';
  value: number;
  time: number;
}

class MockAudioParam {
  value = 0;
  events: ScheduledEvent[] = [];

  setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.events.push({ kind: 'setValue', value, time: startTime });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({ kind: 'linearRamp', value, time: endTime });
    return this;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({ kind: 'expRamp', value, time: endTime });
    return this;
  }

  setTargetAtTime(target: number, startTime: number, _timeConstant: number): this {
    this.value = target;
    this.events.push({ kind: 'setTarget', value: target, time: startTime });
    return this;
  }

  cancelScheduledValues(cancelTime: number): this {
    this.events.push({ kind: 'cancel', value: 0, time: cancelTime });
    return this;
  }
}

class MockAudioBuffer {
  readonly channels: Float32Array[];
  constructor(
    public readonly numberOfChannels: number,
    public readonly length: number,
    public readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

class MockAudioNode {
  connections: Array<MockAudioNode | MockAudioParam> = [];
  disconnected = false;
  connect(target: MockAudioNode | MockAudioParam): MockAudioNode | void {
    this.connections.push(target);
    if (target instanceof MockAudioNode) return target;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class MockGainNode extends MockAudioNode {
  gain = new MockAudioParam();
}

class MockOscillatorNode extends MockAudioNode {
  type: OscillatorType = 'sine';
  frequency = new MockAudioParam();
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockBufferSourceNode extends MockAudioNode {
  buffer: MockAudioBuffer | null = null;
  loop = false;
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new MockAudioParam();
  Q = new MockAudioParam();
}

class MockConvolverNode extends MockAudioNode {
  buffer: MockAudioBuffer | null = null;
}

class MockDynamicsCompressorNode extends MockAudioNode {
  threshold = new MockAudioParam();
  knee = new MockAudioParam();
  ratio = new MockAudioParam();
  attack = new MockAudioParam();
  release = new MockAudioParam();
}

class MockAnalyserNode extends MockAudioNode {
  fftSize = 256;
  getFloatTimeDomainData(array: Float32Array): void {
    array.fill(0.02);
  }
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  static includeConvolver = true;

  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  destination = new MockAudioNode();

  createdNodes: MockAudioNode[] = [];
  createdSources: Array<MockOscillatorNode | MockBufferSourceNode> = [];
  createdBuffers: MockAudioBuffer[] = [];
  convolvers: MockConvolverNode[] = [];
  gains: MockGainNode[] = [];
  oscillators: MockOscillatorNode[] = [];
  filters: MockBiquadFilterNode[] = [];
  bufferSources: MockBufferSourceNode[] = [];
  closed = false;

  constructor(_options?: AudioContextOptions) {
    MockAudioContext.instances.push(this);
    if (MockAudioContext.includeConvolver) {
      this.createConvolver = () => {
        const node = new MockConvolverNode();
        this.createdNodes.push(node);
        this.convolvers.push(node);
        return node as unknown as ConvolverNode;
      };
    }
  }

  createConvolver?: () => ConvolverNode;

  createGain(): GainNode {
    const node = new MockGainNode();
    this.createdNodes.push(node);
    this.gains.push(node);
    return node as unknown as GainNode;
  }

  createOscillator(): OscillatorNode {
    const node = new MockOscillatorNode();
    this.createdNodes.push(node);
    this.createdSources.push(node);
    this.oscillators.push(node);
    return node as unknown as OscillatorNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.createdNodes.push(node);
    this.createdSources.push(node);
    this.bufferSources.push(node);
    return node as unknown as AudioBufferSourceNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.createdNodes.push(node);
    this.filters.push(node);
    return node as unknown as BiquadFilterNode;
  }

  createDynamicsCompressor(): DynamicsCompressorNode {
    const node = new MockDynamicsCompressorNode();
    this.createdNodes.push(node);
    return node as unknown as DynamicsCompressorNode;
  }

  createAnalyser(): AnalyserNode {
    const node = new MockAnalyserNode();
    this.createdNodes.push(node);
    return node as unknown as AnalyserNode;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer {
    const buf = new MockAudioBuffer(numberOfChannels, length, sampleRate);
    this.createdBuffers.push(buf);
    return buf as unknown as AudioBuffer;
  }

  async resume(): Promise<void> {
    this.state = 'running';
  }

  async suspend(): Promise<void> {
    this.state = 'suspended';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
  }
}

function installGlobals() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('AudioContext', MockAudioContext);
  return store;
}

describe('KartAudio warehouse synthesis & lifecycle', () => {
  beforeEach(() => {
    MockAudioContext.instances = [];
    MockAudioContext.includeConvolver = true;
    installGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stays Off with zero AudioContext instances until toggle(), then builds one deterministic concrete-hall ConvolverNode', async () => {
    const audioA = createKartAudio();
    expect(audioA.getState().status).toBe('Off');
    expect(MockAudioContext.instances).toHaveLength(0);

    // Updating before toggle must not allocate any AudioContext.
    const session = createSimulationSession();
    audioA.update(session.getSnapshot(), true);
    expect(MockAudioContext.instances).toHaveLength(0);

    await audioA.toggle();
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(audioA.getState().status).toBe('Running');

    const ctxA = MockAudioContext.instances[0];
    expect(ctxA.convolvers).toHaveLength(1);
    const irA = ctxA.convolvers[0].buffer;
    expect(irA).not.toBeNull();
    expect(irA!.numberOfChannels).toBe(2);
    expect(irA!.length).toBe(Math.round(ctxA.sampleRate * 0.85));

    // Early concrete reflections (12-65 ms) and decaying tail must be non-zero and bounded.
    const leftA = irA!.getChannelData(0);
    const rightA = irA!.getChannelData(1);
    const earlyStart = Math.round(ctxA.sampleRate * 0.012);
    const earlyEnd = Math.round(ctxA.sampleRate * 0.065);
    let earlyEnergy = 0;
    let tailEnergy = 0;
    for (let i = earlyStart; i < earlyEnd; i++) earlyEnergy += Math.abs(leftA[i]) + Math.abs(rightA[i]);
    for (let i = Math.round(ctxA.sampleRate * 0.65); i < irA!.length; i++) tailEnergy += Math.abs(leftA[i]);
    expect(earlyEnergy).toBeGreaterThan(0.1);
    expect(tailEnergy).toBeGreaterThan(0);
    expect(tailEnergy).toBeLessThan(earlyEnergy);

    // Deterministic across separate instances.
    const audioB = createKartAudio();
    await audioB.toggle();
    const irB = MockAudioContext.instances[1].convolvers[0].buffer!;
    expect(Array.from(irB.getChannelData(0).slice(0, 2000))).toEqual(Array.from(leftA.slice(0, 2000)));
    expect(Array.from(irB.getChannelData(1).slice(0, 2000))).toEqual(Array.from(rightA.slice(0, 2000)));

    audioA.dispose();
    audioB.dispose();
  });

  it('falls back cleanly when AudioContext lacks createConvolver', async () => {
    MockAudioContext.includeConvolver = false;
    const audio = createKartAudio();
    await audio.toggle();
    expect(audio.getState().status).toBe('Running');
    expect(MockAudioContext.instances[0].convolvers).toHaveLength(0);
    audio.dispose();
  });

  it('allocates zero audio nodes across 120 updates, 25 resets, mode switches, and Barrier contacts', async () => {
    const audio = createKartAudio();
    const session = createSimulationSession();
    await audio.toggle();

    const ctx = MockAudioContext.instances[0];
    const initialNodeCount = ctx.createdNodes.length;
    const initialSourceCount = ctx.createdSources.length;
    const initialBufferCount = ctx.createdBuffers.length;

    for (let i = 0; i < 120; i++) {
      session.step(1 / 120, { throttle: 1, steer: i % 40 < 20 ? 0.35 : -0.35 });
      audio.update(session.getSnapshot(), true);
    }
    for (let i = 0; i < 25; i++) {
      session.reset();
      audio.reset();
      audio.update(session.getSnapshot(), true);
    }
    session.setPracticeMode('Corner Drill');
    audio.update(session.getSnapshot(), true);
    session.setPracticeMode('Time Trial');
    audio.update(session.getSnapshot(), true);

    for (let i = 0; i < 240 && session.getSnapshot().kart.barrierContactCount === 0; i++) {
      session.step(1 / 120, { throttle: 1, steer: -1 });
      audio.update(session.getSnapshot(), true);
    }
    expect(session.getSnapshot().kart.barrierContactCount).toBeGreaterThan(0);

    expect(ctx.createdNodes.length).toBe(initialNodeCount);
    expect(ctx.createdSources.length).toBe(initialSourceCount);
    expect(ctx.createdBuffers.length).toBe(initialBufferCount);
    audio.dispose();
  });

  it('drives multi-layer electric powertrain, off-throttle regen, brake rotor hiss, LFO tire scrub, and positive Reverse pitch', async () => {
    const audio = createKartAudio();
    const session = createSimulationSession();
    await audio.toggle();
    const ctx = MockAudioContext.instances[0];

    // 1. Forward acceleration: fundamental, stator harmonic, PWM whine (~780 + speed * 148), belt (~340 + speed * 46)
    for (let i = 0; i < 120; i++) {
      session.step(1 / 120, { throttle: 1, steer: 0 });
    }
    const accelSnap = session.getSnapshot();
    const accelSpeed = Math.abs(accelSnap.kart.speedMps);
    expect(accelSpeed).toBeGreaterThan(5);
    audio.update(accelSnap, true);

    const pwmOsc = ctx.oscillators.find((o) =>
      o.type === 'sine' && Math.abs(o.frequency.value - (780 + accelSpeed * 148)) < 25,
    );
    expect(pwmOsc).toBeDefined();
    const pwmGain = pwmOsc!.connections.find((c): c is MockGainNode => c instanceof MockGainNode);
    expect(pwmGain!.gain.value).toBeGreaterThan(0);

    const beltFilter = ctx.filters.find((f) =>
      f.type === 'bandpass' && Math.abs(f.frequency.value - (340 + accelSpeed * 46)) < 25,
    );
    expect(beltFilter).toBeDefined();
    const beltGain = beltFilter!.connections.find((c): c is MockGainNode => c instanceof MockGainNode);
    expect(beltGain!.gain.value).toBeGreaterThan(0);

    // 2. Off-throttle regenerative braking coast-down
    for (let i = 0; i < 15; i++) {
      session.step(1 / 120, { throttle: 0, brake: 0 });
    }
    const coastSnap = session.getSnapshot();
    expect(coastSnap.kart.driveDirection).toBe('Forward');
    expect(coastSnap.kart.speedMps).toBeGreaterThan(1.8);
    expect(coastSnap.kart.throttleInput).toBeLessThan(0.08);
    audio.update(coastSnap, true);

    const regenOsc = ctx.oscillators.find((o) => {
      if (o.type !== 'sine' || o === pwmOsc) return false;
      const g = o.connections.find((c): c is MockGainNode => c instanceof MockGainNode);
      return g !== undefined && g.gain.value > 0 && o.frequency.value > 200 && o.frequency.value < 1000;
    });
    expect(regenOsc).toBeDefined();
    const coastRegenFreq = regenOsc!.frequency.value;
    const coastRegenGain = (regenOsc!.connections[0] as MockGainNode).gain.value;

    // 3. Heavy braking: regen boosted + hydraulic brake rotor hiss (~3400+ Hz bandpass)
    for (let i = 0; i < 10; i++) {
      session.step(1 / 120, { throttle: 0, brake: 1 });
    }
    const brakeSnap = session.getSnapshot();
    audio.update(brakeSnap, true);
    expect(regenOsc!.frequency.value).toBeLessThan(coastRegenFreq);
    expect((regenOsc!.connections[0] as MockGainNode).gain.value).toBeGreaterThan(coastRegenGain * 0.8);

    const rotorFilter = ctx.filters.find((f) => f.type === 'bandpass' && f.frequency.value >= 3300);
    expect(rotorFilter).toBeDefined();
    const rotorGain = rotorFilter!.connections.find((c): c is MockGainNode => c instanceof MockGainNode);
    expect(rotorGain!.gain.value).toBeGreaterThan(0);

    // 4. Dual-band LFO-modulated tire scrub + high-slip squeal
    const lfoOsc = ctx.oscillators.find((o) => o.frequency.value >= 10 && o.frequency.value <= 25);
    expect(lfoOsc).toBeDefined();
    const lfoGain = lfoOsc!.connections.find((c): c is MockGainNode => c instanceof MockGainNode);
    expect(lfoGain).toBeDefined();
    expect(lfoGain!.connections[0]).toBeInstanceOf(MockAudioParam);

    const highSlipSnapshot = {
      ...accelSnap,
      tick: brakeSnap.tick + 1,
      kart: { ...accelSnap.kart, slipRatio: 0.82, axleScrub: 0.72 },
    };
    audio.update(highSlipSnapshot, true);
    expect(lfoGain!.gain.value).toBeGreaterThan(0);
    const squealOsc = ctx.oscillators.find((o) =>
      o.type === 'sine' && o !== pwmOsc && o !== regenOsc && o.frequency.value >= 1000,
    );
    expect(squealOsc).toBeDefined();
    expect((squealOsc!.connections[0] as MockGainNode).gain.value).toBeGreaterThan(0);

    // 5. Reverse driving keeps all frequencies finite and strictly positive
    session.reset();
    for (let i = 0; i < 900 && session.getSnapshot().kart.speedMps > 0; i++) session.step(1 / 120, { brake: 1 });
    session.step(1 / 120, { brake: 0 });
    for (let i = 0; i < 180; i++) session.step(1 / 120, { brake: 1 });
    const reverseSnap = session.getSnapshot();
    expect(reverseSnap.kart.driveDirection).toBe('Reverse');
    audio.update(reverseSnap, true);
    for (const osc of ctx.oscillators) {
      expect(Number.isFinite(osc.frequency.value)).toBe(true);
      expect(osc.frequency.value).toBeGreaterThan(0);
    }
    for (const filter of ctx.filters) {
      expect(Number.isFinite(filter.frequency.value)).toBe(true);
      expect(filter.frequency.value).toBeGreaterThan(0);
    }

    audio.dispose();
  });

  it('triggers hollow HDPE Barrier impact thud & continuous wall-rubbing once per fresh contact, never on repeats or reset', async () => {
    const audio = createKartAudio();
    const session = createSimulationSession();
    await audio.toggle();
    const ctx = MockAudioContext.instances[0];
    const initialNodes = ctx.createdNodes.length;

    // Identify the hollow HDPE wall-rubbing bandpass filter (Q ~ 1.8, ~320 Hz)
    const rubFilter = ctx.filters.find((f) => f.type === 'bandpass' && Math.abs(f.Q.value - 1.8) < 0.05);
    expect(rubFilter).toBeDefined();
    const rubGain = rubFilter!.connections.find((c): c is MockGainNode => c instanceof MockGainNode)!;

    // Identify the pre-created HDPE impact body oscillator (~155 Hz)
    const impactBodyOsc = ctx.oscillators.find((o) => o.type === 'sine' && Math.abs(o.frequency.value - 155) < 5);
    expect(impactBodyOsc).toBeDefined();
    const impactBodyGain = impactBodyOsc!.connections.find((c): c is MockGainNode => c instanceof MockGainNode)!;

    // Step until right before Barrier contact, feeding ticks to audio
    let prevSnap = session.getSnapshot();
    audio.update(prevSnap, true);
    let impactSnap = prevSnap;
    for (let i = 0; i < 240; i++) {
      session.step(1 / 120, { throttle: 1, steer: -1 });
      const snap = session.getSnapshot();
      if (snap.kart.barrierContactCount > prevSnap.kart.barrierContactCount) {
        impactSnap = snap;
        break;
      }
      prevSnap = snap;
      audio.update(snap, true);
    }
    expect(impactSnap.kart.barrierContactCount).toBeGreaterThan(0);

    const eventsBeforeImpact = impactBodyGain.gain.events.length;
    ctx.currentTime = 1.25;
    audio.update(impactSnap, true);

    expect(ctx.createdNodes.length).toBe(initialNodes);
    expect(rubGain.gain.value).toBeGreaterThan(0);

    // Body oscillator scheduled pitch drop 155+ -> 62 Hz and gain attack/decay envelope
    const newGainEvents = impactBodyGain.gain.events.slice(eventsBeforeImpact);
    expect(newGainEvents.some((e) => e.kind === 'linearRamp' && e.value > 0.04)).toBe(true);
    expect(newGainEvents.some((e) => e.kind === 'expRamp' && e.value < 0.001)).toBe(true);
    expect(impactBodyOsc!.frequency.events.some((e) => e.kind === 'expRamp' && e.value <= 65)).toBe(true);

    // Repeating identical contact snapshot 50 times must NOT re-trigger impact
    const countAfterTrigger = impactBodyGain.gain.events.length;
    for (let i = 0; i < 50; i++) {
      audio.update(impactSnap, true);
    }
    expect(impactBodyGain.gain.events.length).toBe(countAfterTrigger);

    // Clear contact cancels wall rub; reset() cancels impact envelope cleanly
    audio.update({
      ...impactSnap,
      tick: impactSnap.tick + 1,
      kart: { ...impactSnap.kart, barrierContact: false, barrierImpactSpeedMps: 0 },
    }, true);
    expect(rubGain.gain.value).toBe(0);

    audio.reset();
    const lastImpactEvent = impactBodyGain.gain.events.at(-1);
    expect(lastImpactEvent?.kind).toBe('setValue');
    expect(lastImpactEvent?.value).toBe(0);

    audio.dispose();
  });

  it('silences output cleanly on mute, zero volume, pause, Time Trial Finished, and double dispose', async () => {
    const audio = createKartAudio();
    const session = createSimulationSession();
    await audio.toggle();
    const ctx = MockAudioContext.instances[0];
    const masterGain = ctx.gains[0];

    for (let i = 0; i < 60; i++) session.step(1 / 120, { throttle: 1 });
    audio.update(session.getSnapshot(), true);
    expect(audio.getState().status).toBe('Running');
    expect(audio.getState().outputLevel).toBeGreaterThan(0);
    expect(masterGain.gain.value).toBeGreaterThan(0);

    // Mute via toggle()
    await audio.toggle();
    expect(audio.getState().status).toBe('Muted');
    expect(audio.getState().outputLevel).toBe(0);
    expect(masterGain.gain.value).toBe(0);

    // Unmute, then setVolume(0)
    await audio.toggle();
    expect(audio.getState().status).toBe('Running');
    audio.setVolume(0);
    expect(audio.getState().status).toBe('Muted');
    expect(masterGain.gain.value).toBe(0);

    // Restore volume, then setActive(false)
    audio.setVolume(0.4);
    expect(audio.getState().status).toBe('Running');
    audio.setActive(false);
    expect(audio.getState().status).toBe('Paused');
    expect(masterGain.gain.value).toBe(0);

    // Resume, then Time Trial 'Finished' forces Paused silence
    audio.setActive(true);
    expect(audio.getState().status).toBe('Running');
    const finishedSnap = {
      ...session.getSnapshot(),
      tick: session.getSnapshot().tick + 1,
      mode: 'Time Trial' as const,
      timeTrial: { ...session.getSnapshot().timeTrial, status: 'Finished' as const },
    };
    audio.update(finishedSnap, true);
    expect(audio.getState().status).toBe('Paused');
    expect(masterGain.gain.value).toBe(0);

    // Double dispose stops all sources, disconnects all nodes, and closes context without errors
    audio.dispose();
    audio.dispose();
    expect(audio.getState().status).toBe('Closed');
    expect(audio.getState().outputLevel).toBe(0);
    expect(ctx.closed).toBe(true);
    expect(ctx.createdSources.every((s) => s.stopped)).toBe(true);
    expect(ctx.createdNodes.every((n) => n.disconnected)).toBe(true);

    // Further calls after dispose are safe no-ops
    await audio.toggle();
    audio.update(session.getSnapshot(), true);
    audio.reset();
    expect(audio.getState().status).toBe('Closed');
  });

  it('persists and restores apex-bite:audio-settings in localStorage', async () => {
    localStorage.setItem('apex-bite:audio-settings', JSON.stringify({ volume: 0.6, muted: true }));
    const audio = createKartAudio();
    expect(audio.getState().volume).toBeCloseTo(0.6);
    await audio.toggle();
    expect(audio.getState().status).toBe('Running');
    audio.setVolume(0.25);
    const saved = JSON.parse(localStorage.getItem('apex-bite:audio-settings')!);
    expect(saved).toEqual({ volume: 0.25, muted: false });
    audio.dispose();
  });
});
