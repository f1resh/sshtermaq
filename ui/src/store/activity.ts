/**
 * Tells the host that the user did something in SSHTermaq (vault:activity), for "Lock without input" in Settings ›
 * Credentials (settings.behavior.lockCredentialsMinutes): the host locks Credentials after that long without a report.
 * Input is a key, a click, the wheel or a moving mouse; output of a program is none. Reports go out at most every few
 * seconds, and only while a time is set.
 */
import { api } from '@/bridge/api';
import { useSettings } from '@/store/data';

/** At most one report in this time (the shortest lock time is 5 minutes). */
export const REPORT_EVERY_MS = 5000;

export function installActivityReports(target: Window = window): () => void {
  let last = -Infinity;
  let at = '';
  const report = () => {
    if (!useSettings.getState().settings.behavior.lockCredentialsMinutes) return;
    const now = performance.now();
    if (now - last < REPORT_EVERY_MS) return;
    last = now;
    api.vault.activity();
  };
  // The browser also sends moves when the page changes under a mouse that rests (a program's output): not input.
  const moved = (e: PointerEvent) => {
    const pos = `${e.screenX},${e.screenY}`;
    if (pos === at) return;
    const first = at === '';
    at = pos;
    if (!first) report();
  };
  const options = { capture: true, passive: true } as const;
  const inputs = ['keydown', 'pointerdown', 'wheel'] as const;
  for (const type of inputs) target.addEventListener(type, report, options);
  target.addEventListener('pointermove', moved, options);
  return () => {
    for (const type of inputs) target.removeEventListener(type, report, options);
    target.removeEventListener('pointermove', moved, options);
  };
}
