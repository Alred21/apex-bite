import type { CameraMode } from '../simulation/types';

export const HELMET_VISOR_OVERLAY_STORAGE_KEY = 'apex-bite:helmet-visor-overlay';

export interface VisorOverlayStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveDefaultStorage(): VisorOverlayStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/** Loads the optional Helmet Cam visor periphery toggle without touching training records. */
export function loadHelmetVisorOverlay(storage?: VisorOverlayStorage): boolean {
  const target = storage ?? resolveDefaultStorage();
  if (!target) return false;
  try {
    const raw = target.getItem(HELMET_VISOR_OVERLAY_STORAGE_KEY);
    return raw === 'true' || raw === '1';
  } catch {
    return false;
  }
}

/** Persists the optional Helmet Cam visor periphery toggle independently of training records. */
export function saveHelmetVisorOverlay(enabled: boolean, storage?: VisorOverlayStorage): void {
  const target = storage ?? resolveDefaultStorage();
  if (!target) return;
  try {
    target.setItem(HELMET_VISOR_OVERLAY_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore blocked storage; live session toggle still applies.
  }
}

/** Creates the peripheral Helmet Cam visor brow overlay element inside the HUD root. */
export function createHelmetVisorOverlay(root: HTMLElement): {
  update(enabled: boolean, mode: CameraMode): void;
} {
  const overlay = root.ownerDocument.createElement('div');
  overlay.id = 'hud-helmet-visor-overlay';
  overlay.className = 'helmet-visor-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.hidden = true;
  root.prepend(overlay);

  function update(enabled: boolean, mode: CameraMode): void {
    overlay.hidden = !(enabled && mode === 'Helmet Cam');
  }

  return { update };
}
