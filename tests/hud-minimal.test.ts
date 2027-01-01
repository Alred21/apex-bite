import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindDriverControls } from '../src/ui/driver-controls';

type Listener = (event: Record<string, unknown>) => void;

function createDomShim() {
  const windowListeners = new Map<string, Listener[]>();
  const documentListeners = new Map<string, Listener[]>();

  class MockElement {
    closest() {
      return null;
    }
  }

  const windowShim = {
    addEventListener(type: string, listener: Listener) {
      const list = windowListeners.get(type) ?? [];
      list.push(listener);
      windowListeners.set(type, list);
    },
    dispatch(type: string, event: Record<string, unknown>) {
      for (const listener of windowListeners.get(type) ?? []) {
        listener(event);
      }
    },
  };

  const documentShim = {
    hidden: false,
    activeElement: null,
    hasFocus: () => true,
    querySelector: () => null,
    addEventListener(type: string, listener: Listener) {
      const list = documentListeners.get(type) ?? [];
      list.push(listener);
      documentListeners.set(type, list);
    },
  };

  vi.stubGlobal('window', windowShim);
  vi.stubGlobal('document', documentShim);
  vi.stubGlobal('Element', MockElement);

  return {
    keyDown(code: string, extra: Record<string, unknown> = {}) {
      const event = {
        code,
        repeat: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        target: null,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...extra,
      };
      windowShim.dispatch('keydown', event);
      return event;
    },
    keyUp(code: string) {
      windowShim.dispatch('keyup', { code });
    },
  };
}

describe('HUD Minimal Mode [H] shortcut reservation and driving continuity', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reserves KeyH for the hud shortcut and rejects remapping driving actions to it', () => {
    createDomShim();
    const controls = bindDriverControls(() => {}, () => {});

    const result = controls.setBinding('accelerator', 'KeyH');
    expect(result.accepted).toBe(false);
    expect(result.message).toContain('reserved for hud');
    expect(controls.getBindings().accelerator).toContain('KeyW');
  });

  it('triggers onShortcut("hud") on KeyH without releasing held driving inputs', () => {
    const dom = createDomShim();
    const shortcuts: string[] = [];
    const onRelease = vi.fn();
    const controls = bindDriverControls((shortcut) => {
      shortcuts.push(shortcut);
    }, onRelease);

    dom.keyDown('KeyW');
    dom.keyDown('KeyA');
    expect(controls.readKeys()).toEqual({
      up: true,
      down: false,
      left: true,
      right: false,
    });

    const hudEvent = dom.keyDown('KeyH');
    expect(hudEvent.defaultPrevented).toBe(true);
    expect(shortcuts).toEqual(['hud']);
    expect(onRelease).not.toHaveBeenCalled();
    expect(controls.readKeys()).toEqual({
      up: true,
      down: false,
      left: true,
      right: false,
    });

    // Repeat KeyH should not re-trigger the toggle
    dom.keyDown('KeyH', { repeat: true });
    expect(shortcuts).toEqual(['hud']);

    dom.keyUp('KeyH');
    dom.keyUp('KeyA');
    dom.keyUp('KeyW');
    expect(controls.readKeys()).toEqual({
      up: false,
      down: false,
      left: false,
      right: false,
    });
  });
});
