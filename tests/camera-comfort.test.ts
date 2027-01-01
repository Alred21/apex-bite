import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSimulationSession } from '../src/simulation/session';
import {
  createHelmetVisorOverlay,
  HELMET_VISOR_OVERLAY_STORAGE_KEY,
  loadHelmetVisorOverlay,
  saveHelmetVisorOverlay,
} from '../src/ui/helmet-visor';

describe('Camera comfort through SimulationSession', () => {
  it('retains adjustable field of view and fully disabled motion across reset and view changes', () => {
    const session = createSimulationSession();
    session.setCameraSettings({ fieldOfViewDegrees: 76, motionStrength: 0 });
    for (let i = 0; i < 35; i++) session.step(1 / 120, { throttle: 1, steer: 0.25 });
    const before = session.getSnapshot();
    expect(before.camera.settings).toEqual({ fieldOfViewDegrees: 76, motionStrength: 0 });
    expect(before.camera.rollRad).toBe(0);
    const helmet = session.toggleCamera();
    expect(helmet.camera.mode).toBe('Helmet Cam');
    expect(helmet.camera.settings).toEqual(before.camera.settings);
    expect(helmet.kart).toEqual(before.kart);
    const reset = session.reset();
    expect(reset.camera.settings).toEqual(before.camera.settings);
    expect(reset.camera.rollRad).toBe(0);
  });

  it('places Helmet Cam at a reclined seated adult eye height while retaining a clear forward sightline', () => {
    const session = createSimulationSession();
    session.setCameraSettings({ motionStrength: 0 });
    const snapshot = session.toggleCamera();
    expect(snapshot.camera.position.y).toBeGreaterThanOrEqual(0.70);
    expect(snapshot.camera.position.y).toBeLessThanOrEqual(0.82);
    expect(snapshot.camera.lookAt.y).toBeLessThan(snapshot.camera.position.y);
    // A gentle downward angle leaves the track ahead rather than the lap in view.
    const distance = Math.hypot(snapshot.camera.lookAt.x - snapshot.camera.position.x,
      snapshot.camera.lookAt.z - snapshot.camera.position.z);
    expect((snapshot.camera.position.y - snapshot.camera.lookAt.y) / distance).toBeLessThan(0.3);
  });

  it('adds bounded feedback without changing Kart motion, Ghost Karts or portable records', () => {
    const still = createSimulationSession();
    const feedback = createSimulationSession();
    still.setCameraSettings({ motionStrength: 0 });
    feedback.setCameraSettings({ motionStrength: 1 });
    for (let i = 0; i < 40; i++) {
      const input = { throttle: 1, steer: 0.25 };
      still.step(1 / 120, input);
      feedback.step(1 / 120, input);
    }
    const a = still.getSnapshot();
    const b = feedback.getSnapshot();
    expect(b.kart).toEqual(a.kart);
    expect(b.ghost).toEqual(a.ghost);
    expect(b.lap).toEqual(a.lap);
    expect(feedback.exportTrainingDataJson()).toBe(still.exportTrainingDataJson());
    expect(Math.abs(b.camera.rollRad)).toBeGreaterThan(0.0001);
    expect(Math.abs(b.camera.rollRad)).toBeLessThan(Math.PI / 90);
    expect(Math.hypot(
      b.camera.position.x - a.camera.position.x,
      b.camera.position.y - a.camera.position.y,
      b.camera.position.z - a.camera.position.z,
    )).toBeLessThan(0.15);
    expect(feedback.getSnapshot().camera).toEqual(b.camera);
    feedback.setCameraSettings({ motionStrength: 0 });
    expect(feedback.getSnapshot().camera).toEqual(a.camera);
  });

  it('keeps settings finite and starts view switches and resets without inherited camera feedback', () => {
    const session = createSimulationSession();
    expect(session.setCameraSettings({ fieldOfViewDegrees: 400, motionStrength: 3 }).camera.settings)
      .toEqual({ fieldOfViewDegrees: 90, motionStrength: 1 });
    expect(session.setCameraSettings({ fieldOfViewDegrees: Number.NaN, motionStrength: Number.NaN }).camera.settings)
      .toEqual({ fieldOfViewDegrees: 90, motionStrength: 1 });
    for (let i = 0; i < 30; i++) session.step(1 / 120, { throttle: 1, steer: 0.3 });
    expect(Math.abs(session.getSnapshot().camera.rollRad)).toBeGreaterThan(0);
    expect(session.toggleCamera().camera.rollRad).toBe(0);
    for (let i = 0; i < 30; i++) session.step(1 / 120, { throttle: 1, steer: 0.3 });
    expect(session.reset().camera.rollRad).toBe(0);
    expect(session.setCameraSettings({ fieldOfViewDegrees: 10, motionStrength: -3 }).camera.settings)
      .toEqual({ fieldOfViewDegrees: 50, motionStrength: 0 });
  });

  it('lets a Barrier-contact camera impulse settle instead of shaking continuously', () => {
    const session = createSimulationSession();
    session.setCameraSettings({ motionStrength: 1 });
    let snapshot = session.getSnapshot();
    for (let i = 0; i < 600 && !snapshot.kart.barrierContact; i++) {
      snapshot = session.step(1 / 120, { throttle: 1 });
    }
    expect(snapshot.kart.barrierContact).toBe(true);
    expect(snapshot.camera.position.y).toBeGreaterThan(2.101);
    const impactHeight = snapshot.camera.position.y;
    for (let i = 0; i < 120; i++) snapshot = session.step(1 / 120, { brake: 1 });
    expect(snapshot.camera.position.y).toBeLessThan(impactHeight - 0.001);
    expect(snapshot.camera.position.y).toBeLessThan(2.101);
  });

  it('applies bounded Helmet Cam look-to-apex yaw at speed while staying zero at standstill or 0% motion', () => {
    const still = createSimulationSession();
    still.setCameraSettings({ motionStrength: 0 });
    still.toggleCamera();

    const active = createSimulationSession();
    active.setCameraSettings({ motionStrength: 1 });
    active.toggleCamera();

    const signedLookOffset = (cam: ReturnType<typeof active.getSnapshot>['camera'], headingRad: number) => {
      const dx = cam.lookAt.x - cam.position.x;
      const dz = cam.lookAt.z - cam.position.z;
      const lookAngle = Math.atan2(dz, dx);
      return Math.atan2(Math.sin(lookAngle - headingRad), Math.cos(lookAngle - headingRad));
    };

    // At speed steering right (+1), look ray turns clockwise into the right apex.
    for (let i = 0; i < 45; i++) {
      still.step(1 / 120, { throttle: 1, steer: 0.8 });
      active.step(1 / 120, { throttle: 1, steer: 0.8 });
    }
    const stillRight = still.getSnapshot();
    const activeRight = active.getSnapshot();
    expect(signedLookOffset(stillRight.camera, stillRight.kart.headingRad)).toBeCloseTo(0, 10);
    const rightYaw = signedLookOffset(activeRight.camera, activeRight.kart.headingRad);
    expect(rightYaw).toBeGreaterThan(0.01);
    expect(rightYaw).toBeLessThanOrEqual(0.11);

    // Turning motionStrength to 0 immediately zeroes look-to-apex yaw.
    active.setCameraSettings({ motionStrength: 0 });
    const disabled = active.getSnapshot();
    expect(disabled.camera).toEqual(stillRight.camera);

    // At standstill, steering must NOT trigger look-to-apex yaw.
    const stopped = createSimulationSession();
    stopped.setCameraSettings({ motionStrength: 1 });
    stopped.toggleCamera();
    for (let i = 0; i < 360; i++) {
      stopped.step(1 / 120, { brake: 1 });
    }
    expect(Math.abs(stopped.getSnapshot().kart.speedMps)).toBeLessThan(0.05);
    for (let i = 0; i < 60; i++) {
      stopped.step(1 / 120, { brake: 1, steer: 1 });
    }
    const stoppedSnap = stopped.getSnapshot();
    expect(signedLookOffset(stoppedSnap.camera, stoppedSnap.kart.headingRad)).toBeCloseTo(0, 10);
  });

  it('adds subtle speed- and scrub-gated Helmet Cam micro-vibration while staying zero at standstill or 0% motion', () => {
    const still = createSimulationSession();
    still.setCameraSettings({ motionStrength: 0 });
    still.toggleCamera();

    const active = createSimulationSession();
    active.setCameraSettings({ motionStrength: 1 });
    active.toggleCamera();

    const ySamples: number[] = [];
    for (let i = 0; i < 30; i++) {
      still.step(1 / 120, { throttle: 1, steer: 0.35 });
      const snap = active.step(1 / 120, { throttle: 1, steer: 0.35 });
      ySamples.push(snap.camera.position.y);
      expect(snap.camera.position.y).toBeGreaterThanOrEqual(0.70);
      expect(snap.camera.position.y).toBeLessThanOrEqual(0.82);
    }
    const ySpan = Math.max(...ySamples) - Math.min(...ySamples);
    expect(ySpan).toBeGreaterThan(0.001);
    expect(ySpan).toBeLessThan(0.02);

    const a = still.getSnapshot();
    expect(a.camera.position.y).toBe(0.75);
    active.setCameraSettings({ motionStrength: 0 });
    expect(active.getSnapshot().camera).toEqual(a.camera);

    // At standstill, micro-vibration must remain strictly 0 even at 100% motion.
    const stopped = createSimulationSession();
    stopped.selectDrillTarget('T1');
    stopped.setCameraSettings({ motionStrength: 1 });
    stopped.toggleCamera();
    for (let i = 0; i < 300 && Math.abs(stopped.getSnapshot().kart.speedMps) > 0.01; i++) {
      stopped.step(1 / 120, { brake: 1 });
    }
    expect(stopped.getSnapshot().kart.barrierContactCount).toBe(0);
    expect(Math.abs(stopped.getSnapshot().kart.speedMps)).toBeLessThan(0.05);
    for (let i = 0; i < 20; i++) {
      const snap = stopped.step(1 / 120, { brake: 1 });
      expect(snap.camera.position.y).toBe(0.75);
    }
  });

  it('applies bounded Chase Cam dynamic yaw-lag during sustained cornering within displacement and roll limits', () => {
    const still = createSimulationSession();
    still.setCameraSettings({ motionStrength: 0 });
    const active = createSimulationSession();
    active.setCameraSettings({ motionStrength: 1 });

    // Slow to hairpin speed (~4.8 m/s) from Flying Start, then hold sustained right turn into T1.
    for (let i = 0; i < 240; i++) {
      const input = i < 130 ? { brake: 1 } : { throttle: 0.25, steer: 0.9 };
      still.step(1 / 120, input);
      active.step(1 / 120, input);
    }
    const a = still.getSnapshot();
    const b = active.getSnapshot();
    expect(b.camera.mode).toBe('Chase Cam');
    expect(b.kart.barrierContactCount).toBe(0);

    // Right vector in (x, z) plane when headingRad increases clockwise from +x to +z.
    const rightX = -Math.sin(a.kart.headingRad);
    const rightZ = Math.cos(a.kart.headingRad);
    const lateralDelta =
      (b.camera.position.x - a.camera.position.x) * rightX +
      (b.camera.position.z - a.camera.position.z) * rightZ;
    // Dynamic yaw-lag swings the rear camera inside the right turn (+right).
    expect(lateralDelta).toBeGreaterThan(0.002);

    const displacement = Math.hypot(
      b.camera.position.x - a.camera.position.x,
      b.camera.position.y - a.camera.position.y,
      b.camera.position.z - a.camera.position.z,
    );
    expect(displacement).toBeLessThan(0.15);
    expect(Math.abs(b.camera.rollRad)).toBeLessThan(Math.PI / 90);
  });

  it('clears residual look-to-apex, yaw-lag and micro-vibration on toggle and reset without affecting physics or records', () => {
    const still = createSimulationSession();
    still.setCameraSettings({ motionStrength: 0 });
    still.toggleCamera();

    const active = createSimulationSession();
    active.setCameraSettings({ motionStrength: 1 });
    active.toggleCamera();

    for (let i = 0; i < 45; i++) {
      const input = { throttle: 1, steer: 0.45 };
      still.step(1 / 120, input);
      active.step(1 / 120, input);
    }
    const beforeStill = still.getSnapshot();
    const beforeActive = active.getSnapshot();
    expect(beforeActive.kart).toEqual(beforeStill.kart);
    expect(beforeActive.ghost).toEqual(beforeStill.ghost);
    expect(beforeActive.lap).toEqual(beforeStill.lap);
    expect(active.exportTrainingDataJson()).toBe(still.exportTrainingDataJson());
    expect(beforeActive.camera).not.toEqual(beforeStill.camera);

    // Toggling to Chase Cam clears residual Chase Cam lag/roll/g-shift immediately.
    const toggledStill = still.toggleCamera();
    const toggledActive = active.toggleCamera();
    expect(toggledActive.camera).toEqual({
      ...toggledStill.camera,
      settings: toggledActive.camera.settings,
    });

    // Stepping in Chase Cam builds lag/roll, then reset() clears it immediately.
    for (let i = 0; i < 30; i++) {
      still.step(1 / 120, { throttle: 1, steer: -0.4 });
      active.step(1 / 120, { throttle: 1, steer: -0.4 });
    }
    const resetStill = still.reset();
    const resetActive = active.reset();
    expect(resetActive.camera).toEqual({
      ...resetStill.camera,
      settings: resetActive.camera.settings,
    });

    // Same for Corner Drill Flying Entry reset in Helmet Cam.
    still.selectDrillTarget('T3');
    active.selectDrillTarget('T3');
    still.toggleCamera();
    active.toggleCamera();
    for (let i = 0; i < 30; i++) {
      still.step(1 / 120, { throttle: 0.6, steer: -0.5 });
      active.step(1 / 120, { throttle: 0.6, steer: -0.5 });
    }
    const drillResetStill = still.reset();
    const drillResetActive = active.reset();
    expect(drillResetActive.camera).toEqual({
      ...drillResetStill.camera,
      settings: drillResetActive.camera.settings,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults Helmet Cam visor periphery overlay to off and persists independently of training records', () => {
    // Without browser storage, defaults safely to false.
    expect(loadHelmetVisorOverlay()).toBe(false);

    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    vi.stubGlobal('localStorage', storage);

    const session = createSimulationSession({ storage });
    const baselineExport = session.exportTrainingDataJson();

    expect(loadHelmetVisorOverlay()).toBe(false);
    saveHelmetVisorOverlay(true);
    expect(store.get(HELMET_VISOR_OVERLAY_STORAGE_KEY)).toBe('true');
    expect(loadHelmetVisorOverlay()).toBe(true);
    expect(session.exportTrainingDataJson()).toBe(baselineExport);

    saveHelmetVisorOverlay(false);
    expect(loadHelmetVisorOverlay()).toBe(false);
    expect(session.exportTrainingDataJson()).toBe(baselineExport);

    // Overlay element stays hidden unless enabled AND in Helmet Cam.
    const attrs = new Map<string, string>();
    const fakeOverlay = {
      id: '',
      className: '',
      hidden: false,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      getAttribute: (name: string) => attrs.get(name) ?? null,
    };
    const appended: unknown[] = [];
    const fakeRoot = {
      ownerDocument: {
        createElement: (tag: string) => {
          expect(tag).toBe('div');
          return fakeOverlay;
        },
      },
      append: (el: unknown) => appended.push(el),
      prepend: (el: unknown) => appended.push(el),
    } as unknown as HTMLElement;

    const overlay = createHelmetVisorOverlay(fakeRoot);
    expect(appended).toContain(fakeOverlay);
    expect(fakeOverlay.id).toBe('hud-helmet-visor-overlay');
    expect(fakeOverlay.className).toBe('helmet-visor-overlay');
    expect(fakeOverlay.getAttribute('aria-hidden')).toBe('true');
    expect(fakeOverlay.hidden).toBe(true);

    overlay.update(true, 'Chase Cam');
    expect(fakeOverlay.hidden).toBe(true);

    overlay.update(true, 'Helmet Cam');
    expect(fakeOverlay.hidden).toBe(false);

    overlay.update(false, 'Helmet Cam');
    expect(fakeOverlay.hidden).toBe(true);
  });
});
