/**
 * Tables of form fields for the session editor and the settings: each entry says which field to change, how, and
 * which stored value must then change. A test applies a table, compares what was stored before and after (exactly those
 * values and nothing else), opens the form again and checks that every field shows what was saved.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import type { AppSettings, SessionConfig } from '../src/shared/types';

/** A field by its label, or the control of a section without a label of its own. */
type Where = string | { section: string };

export interface Change {
  /** Stored path ("ssh.auth.agent") and value. */
  path: string;
  stored: unknown;
  apply(scope: Locator): Promise<void>;
  shows(scope: Locator): Promise<void>;
}

/**
 * The container of a field: a settings row, a labelled field or a titled section (dialogs/common/controls.tsx). The
 * labels of rows are plain text beside the control, not <label>s, so the control can't be found by its label alone.
 */
export function field(scope: Locator, where: Where): Locator {
  if (typeof where !== 'string')
    return scope.locator(`.dlg-section:has(> .dlg-section__header .dlg-section__title:text-is(${JSON.stringify(where.section)}))`);
  const label = JSON.stringify(where);
  return scope.locator(`.dlg-row:has(> .dlg-row__text > .dlg-row__label:text-is(${label})), .field:has(> .field__label:text-is(${label}))`);
}

/** An on/off row. */
export function flip(where: Where, path: string, stored: boolean): Change {
  const input = (s: Locator) => field(s, where).getByRole('switch');
  return {
    path,
    stored,
    apply: async (s) => {
      await expect(input(s)).toBeChecked({ checked: !stored });
      await field(s, where).locator('label.switch').click();   // the input itself is hidden behind its track
    },
    shows: (s) => expect(input(s)).toBeChecked({ checked: stored })
  };
}

/** One of a row of buttons, colours or scheme cards. */
export function pick(where: Where, option: string, path: string, stored: unknown): Change {
  const radio = (s: Locator) => field(s, where).getByRole('radio', { name: option, exact: true });
  return {
    path,
    stored,
    apply: async (s) => {
      await expect(radio(s)).not.toBeChecked();
      await radio(s).click();
    },
    shows: (s) => expect(radio(s)).toBeChecked()
  };
}

/** A drop-down list. */
export function choose(where: Where, option: string, path: string, stored: unknown): Change {
  const select = (s: Locator) => field(s, where).locator('select');
  const chosen = (s: Locator) => select(s).locator('option:checked');
  return {
    path,
    stored,
    apply: async (s) => {
      await expect(chosen(s)).not.toHaveText(option);
      await select(s).selectOption({ label: option });
    },
    shows: (s) => expect(chosen(s)).toHaveText(option)
  };
}

/** A text, number or combo box. */
export function type(where: Where, text: string, path: string, stored: unknown = text): Change {
  const input = (s: Locator) => field(s, where).locator('input:not([type="checkbox"]), textarea').first();
  return {
    path,
    stored,
    apply: async (s) => {
      await expect(input(s)).not.toHaveValue(text);
      await input(s).fill(text);
      // A combo box shows its suggestions over the next fields: Escape closes the list (and not the dialog).
      if ((await input(s).getAttribute('aria-expanded')) === 'true') {
        await input(s).press('Escape');
        await expect(input(s)).toHaveAttribute('aria-expanded', 'false');
      }
    },
    shows: (s) => expect(input(s)).toHaveValue(text)
  };
}

/** A slider. */
export function slide(where: Where, value: number, path: string): Change {
  const input = (s: Locator) => field(s, where).locator('input[type="range"]');
  return {
    path,
    stored: value,
    apply: async (s) => {
      await expect(input(s)).not.toHaveValue(String(value));
      await input(s).fill(String(value));
    },
    shows: (s) => expect(input(s)).toHaveValue(String(value))
  };
}

export async function applyAll(scope: Locator, changes: Change[]): Promise<void> {
  for (const c of changes) await c.apply(scope);
}
export async function showsAll(scope: Locator, changes: Change[]): Promise<void> {
  for (const c of changes) await c.shows(scope);
}

/** What the changes must have stored, by path. */
export const storedBy = (changes: Change[]): Record<string, unknown> => Object.fromEntries(changes.map((c) => [c.path, c.stored]));

function flatten(v: unknown, path = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, path ? `${path}.${k}` : k, out);
  } else if (v !== undefined) out[path] = v;
  return out;
}

/** The values that differ, by path (lists as a whole); a value that is gone is `undefined`. */
export function changed(before: unknown, after: unknown): Record<string, unknown> {
  const a = flatten(before);
  const b = flatten(after);
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out[k] = b[k];
  return out;
}

/** What the host has stored: the sessions, the folders of their tree, the settings. */
export function stored(page: Page): Promise<{ sessions: SessionConfig[]; folders: string[]; settings: AppSettings }> {
  return page.evaluate(async () => {
    const module = '/src/bridge/api.ts';   // served by Vite in the page; a variable, so tsc doesn't look for it
    const { api } = (await import(module)) as typeof import('../src/bridge/api');
    return { sessions: await api.sessions.list(), folders: await api.sessions.folders(), settings: await api.settings.get() };
  });
}

/** One saved session, by name (without the times that every save changes). */
export async function storedSession(page: Page, name: string): Promise<Omit<SessionConfig, 'updatedAt' | 'lastUsedAt'>> {
  const found = (await stored(page)).sessions.filter((s) => s.name === name);
  expect(found, `saved sessions named ${name}`).toHaveLength(1);
  const { updatedAt: _u, lastUsedAt: _l, ...rest } = found[0];
  return rest;
}
