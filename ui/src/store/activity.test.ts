import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/bridge/api';
import { createDefaultSettings } from '@shared/defaults';
import { installActivityReports, REPORT_EVERY_MS } from './activity';
import { useSettings } from './data';

/** An event target in place of the window (the unit tests have no page). */
const target = new EventTarget() as unknown as Window;
const input = (type: string, at?: { x: number; y: number }) =>
  target.dispatchEvent(Object.assign(new Event(type), at ? { screenX: at.x, screenY: at.y } : {}));

function lockAfter(minutes: number) {
  const settings = createDefaultSettings();
  settings.behavior.lockCredentialsMinutes = minutes;
  useSettings.setState({ settings });
}

describe('activity reports for "Lock without input"', () => {
  let reports: ReturnType<typeof vi.spyOn>;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    reports = vi.spyOn(api.vault, 'activity').mockImplementation(() => undefined);
    lockAfter(5);
    stop = installActivityReports(target);
  });
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('a key, a click and the wheel count; at most one report every few seconds', () => {
    input('keydown');
    input('keydown');
    input('pointerdown');
    expect(reports).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(REPORT_EVERY_MS - 1);
    input('wheel');
    expect(reports).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    input('wheel');
    expect(reports).toHaveBeenCalledTimes(2);
  });

  it('a moving mouse counts, a resting one does not', () => {
    input('pointermove', { x: 10, y: 10 });  // where it is
    input('pointermove', { x: 10, y: 10 });  // the page moved under it
    expect(reports).not.toHaveBeenCalled();
    input('pointermove', { x: 11, y: 10 });
    expect(reports).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(REPORT_EVERY_MS);
    input('pointermove', { x: 11, y: 10 });
    expect(reports).toHaveBeenCalledTimes(1);
  });

  it('nothing is sent while the time is "Never", nor after it is taken down', () => {
    lockAfter(0);
    input('keydown');
    expect(reports).not.toHaveBeenCalled();
    lockAfter(5);
    stop();
    input('keydown');
    expect(reports).not.toHaveBeenCalled();
  });
});
