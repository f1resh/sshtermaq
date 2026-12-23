/**
 * Snippets model (pure; unit-tested): placeholders, the text a run sends, which panes it reaches and why it can't
 * run, session tags, the password warning, and the snippets tree of the sidebar's Snippets list.
 */
import { normalizeFolder, sessionLabel } from '@shared/defaults';
import type { Snippet, SnippetVariable } from '@shared/types';
import type { PaneState, TabState } from '@/store/workspace';
import { paneIdsOf } from '@/store/workspace';

/* -------------------------------------------------------------------------- */
/* Placeholders                                                                */
/* -------------------------------------------------------------------------- */

/** {{host}} {{user}} {{port}} {{session}}: filled from the pane's session. */
export const BUILTIN_PLACEHOLDERS = ['host', 'user', 'port', 'session'] as const;
export type BuiltinPlaceholder = (typeof BUILTIN_PLACEHOLDERS)[number];

/** A value asked for when the snippet runs: {{?Name}}, {{?Name:default}}, or a variable that asks. */
export interface SnippetParam {
  name: string;
  defaultValue: string;
  /** A variable's own value: offered each time, instead of what was typed last. */
  preset?: boolean;
}

/**
 * `{{ name }}`, `{{?Name}}`, `{{?Name:default}}`. Group 1: '?' for an asked value; 2: the name (no braces or colon);
 * 3: the default (after the first colon; may hold colons). Spaces around the name are allowed.
 */
const PLACEHOLDER = /\{\{\s*(\?)?\s*([^{}:]*?)\s*(?::([^{}]*))?\}\}/g;

const isBuiltin = (name: string): name is BuiltinPlaceholder => (BUILTIN_PLACEHOLDERS as readonly string[]).includes(name.toLowerCase());

/** Names that look like secrets: a password field, never offered again, not shown in the list. */
export const isSecretName = (name: string) => /pass|secret|token|key/i.test(name);

/** The variable a placeholder stands for: {{name}}, without a default, not one of the session's. */
const variableOf = (variables: readonly SnippetVariable[], name: string, def: string | undefined) =>
  def === undefined && !isBuiltin(name) ? variables.find((v) => v.name === name) : undefined;

/**
 * The asked values of a text, once each (first default wins), in order of appearance. With `ctx`, a variable's value is
 * offered with the session's placeholders filled in.
 */
export function snippetParams(text: string, variables: readonly SnippetVariable[] = [], ctx?: PlaceholderContext): SnippetParam[] {
  const out: SnippetParam[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const [, ask, name, def] = m;
    if (!name) continue;
    const variable = ask ? undefined : variableOf(variables, name, def);
    if (!ask && !variable?.ask) continue;
    const existing = out.find((p) => p.name === name);
    const value = variable ? (ctx ? fillSession(variable.value, ctx) : variable.value) : (def?.trim() ?? '');
    const preset = !!variable && !!value;
    if (!existing) out.push(preset ? { name, defaultValue: value, preset } : { name, defaultValue: value });
    else if (preset || (!existing.defaultValue && value)) Object.assign(existing, { defaultValue: value }, preset && { preset });
  }
  return out;
}

export type PlaceholderContext = Record<BuiltinPlaceholder, string>;

/** {{host}} etc. for a pane's session (empty where the session has none, e.g. a local terminal's host). */
export function placeholderContext(pane: Pick<PaneState, 'session'>): PlaceholderContext {
  const s = pane.session;
  const network = s.protocol !== 'local' && s.protocol !== 'serial';
  return {
    host: network ? s.host : '',
    user: s.username,
    port: network && s.port ? String(s.port) : '',
    session: sessionLabel(s)
  };
}

const sessionValue = (ctx: PlaceholderContext, name: string, def: string | undefined) =>
  ctx[name.toLowerCase() as BuiltinPlaceholder] || (def?.trim() ?? '');

/** Only {{host}} etc. filled in: for a variable's value ("https://{{host}}:8444"). */
const fillSession = (text: string, ctx: PlaceholderContext) =>
  text.replace(PLACEHOLDER, (whole, ask: string | undefined, name: string, def: string | undefined) => (!ask && isBuiltin(name) ? sessionValue(ctx, name, def) : whole));

/**
 * The text with placeholders filled; an unknown {{…}} (not a built-in, not asked, no variable with a value) stays as
 * written: other programs use the same braces. A built-in may carry a default for sessions without that value:
 * {{user:root}}. What is filled in is not looked through again.
 */
export function fillSnippet(text: string, ctx: PlaceholderContext, values: Record<string, string>, variables: readonly SnippetVariable[] = []): string {
  return text.replace(PLACEHOLDER, (whole, ask: string | undefined, name: string, def: string | undefined) => {
    if (ask) return name ? (values[name] ?? def?.trim() ?? '') : whole;
    if (isBuiltin(name)) return sessionValue(ctx, name, def);
    const variable = variableOf(variables, name, def);
    if (variable?.ask) return values[name] ?? fillSession(variable.value, ctx);
    return variable?.value ? fillSession(variable.value, ctx) : whole;
  });
}

/* -------------------------------------------------------------------------- */
/* Variables                                                                   */
/* -------------------------------------------------------------------------- */

const VARIABLE_NAME = /^[\p{L}_][\p{L}\p{N}_-]*$/u;

/** A row of the editor's Variables: stored, or only seen in the text so far. */
export interface VariableRow extends SnippetVariable {
  /** The text has {{name}}. */
  used: boolean;
}

/** The {{name}}s of the text in order, then the variables it does not use. Names no variable can have are left out. */
export function variableRows(text: string, variables: readonly SnippetVariable[]): VariableRow[] {
  const rows: VariableRow[] = [];
  for (const [, ask, name, def] of text.matchAll(PLACEHOLDER)) {
    if (ask || def !== undefined || isBuiltin(name) || !VARIABLE_NAME.test(name) || rows.some((r) => r.name === name)) continue;
    rows.push({ ...(variables.find((v) => v.name === name) ?? { name, value: '', ask: false }), used: true });
  }
  return [...rows, ...variables.filter((v) => !rows.some((r) => r.name === v.name)).map((v) => ({ ...v, used: false }))];
}

/** Why a variable can't be called `name`; `others` are the names of the other ones. */
export function variableNameError(name: string, others: readonly string[]): string | null {
  if (!name) return 'Enter a name';
  if (isBuiltin(name)) return `{{${name.toLowerCase()}}} is filled in from the session`;
  if (!VARIABLE_NAME.test(name)) return 'Letters, digits, _ and -; not a digit first';
  if (others.includes(name)) return 'There is already a variable with this name';
  return null;
}

/** The text with every {{from}} written {{to}}. */
export const renameInText = (text: string, from: string, to: string) =>
  text.replace(PLACEHOLDER, (whole, ask: string | undefined, name: string, def: string | undefined) => (!ask && def === undefined && name === from ? `{{${to}}}` : whole));

/**
 * "Add variable": {{name}} (a free name) instead of the selected part of the text, which becomes its value; without a
 * selection, or one a value can't be, at the end of it.
 */
export function insertVariable(text: string, start: number, end: number, taken: readonly string[]): { text: string; variable: SnippetVariable } {
  let name = 'name';
  for (let i = 2; taken.includes(name); i++) name = `name${i}`;
  const picked = text.slice(start, end);
  const value = /[\r\n{}]/.test(picked) || !picked.trim() ? '' : picked;
  return { text: `${text.slice(0, value ? start : end)}{{${name}}}${text.slice(end)}`, variable: { name, value, ask: false } };
}

/* -------------------------------------------------------------------------- */
/* What a run sends                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The writes of a run, in order. Lines end with Enter (\r, as the keyboard sends it); the last one only when `enter`.
 * Trailing empty lines are dropped. Without a pause the whole text is one write; with one, one write per line.
 */
export function snippetChunks(text: string, enter: boolean, pause: boolean): string[] {
  const body = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!body) return enter ? ['\r'] : [];
  const lines = body.split('\n');
  if (!pause) return [lines.join('\r') + (enter ? '\r' : '')];
  return lines.map((l, i) => l + (i < lines.length - 1 || enter ? '\r' : ''));
}

/* -------------------------------------------------------------------------- */
/* Where a run goes                                                            */
/* -------------------------------------------------------------------------- */

/** Why a snippet can't run in this pane (the tooltip of a greyed-out snippet); null when it can. */
export function runBlocker(pane: PaneState | undefined): string | null {
  if (!pane) return 'Open a terminal tab to run snippets';
  if (pane.kind === 'files') return 'A file manager tab has no terminal';
  if (pane.deferStart) return 'This local terminal has not started: press Enter in it first';
  switch (pane.status) {
    case 'connected':
      return null;
    case 'connecting':
    case 'authenticating':
      return 'The terminal is still connecting';
    default:
      return 'The terminal is not connected';
  }
}

/**
 * The panes a run writes to: the pane (every connected terminal pane of its tab when the tab broadcasts, as typing
 * does), or with `allPanes` every connected terminal pane of the tab once.
 */
export function runTargets(pane: PaneState, tab: TabState | undefined, panes: Record<string, PaneState>, allPanes: boolean): PaneState[] {
  if (!tab || (!allPanes && !tab.broadcast)) return [pane];
  return paneIdsOf(tab.layout)
    .map((id) => panes[id])
    .filter((p): p is PaneState => !!p && p.kind === 'terminal' && p.status === 'connected' && !p.deferStart);
}

/* -------------------------------------------------------------------------- */
/* Session tags                                                                */
/* -------------------------------------------------------------------------- */

export const isTagged = (s: Snippet) => s.sessionIds.length > 0 || s.sessionFolders.length > 0;

/** Tagged for this saved session: its id, or a folder it is in (subfolders included). */
export function taggedFor(s: Snippet, sessionId: string | null | undefined, sessionFolder: string | undefined): boolean {
  if (!sessionId) return false;
  if (s.sessionIds.includes(sessionId)) return true;
  const folder = normalizeFolder(sessionFolder);
  return !!folder && s.sessionFolders.some((f) => folder === f || folder.startsWith(f + '/'));
}

/* -------------------------------------------------------------------------- */
/* Secrets                                                                     */
/* -------------------------------------------------------------------------- */

const SECRET_PATTERNS = [
  /\b(password|passwd|pwd|pass|secret|token|api[_-]?key)\s*[=:]\s*\S/i,
  /--(password|passwd|pass|secret|token)(=|\s+)[^\s-]/i,
  /\b(mysql|mariadb|mysqldump|mysqladmin)\b[^\n]*\s-p[^\s{]/,
  /\bsshpass\s+-p\s*\S/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i
];

/** True when the text or a variable looks like it holds a password (asked placeholders and empty variables don't count). */
export function looksLikeSecret(text: string, variables: readonly SnippetVariable[] = []): boolean {
  if (variables.some((v) => v.value && isSecretName(v.name))) return true;
  const plain = text.replace(PLACEHOLDER, (whole, ask: string | undefined, name: string, def: string | undefined) =>
    ask ? '' : (variableOf(variables, name, def)?.value ?? whole)
  );
  return SECRET_PATTERNS.some((re) => re.test(plain));
}

/* -------------------------------------------------------------------------- */
/* Tree                                                                        */
/* -------------------------------------------------------------------------- */

export interface SnippetFolderNode {
  path: string;
  name: string;
  folders: SnippetFolderNode[];
  snippets: Snippet[];
  /** Snippets in this folder and below (after filtering). */
  count: number;
}

export type SnippetRow =
  | { kind: 'folder'; key: string; depth: number; folder: SnippetFolderNode; expanded: boolean }
  | { kind: 'snippet'; key: string; depth: number; snippet: Snippet };

export const snippetFolderKey = (path: string) => `f:${path}`;
export const snippetKey = (id: string) => `n:${id}`;

/** Every search token appears in the name, text, variables, note or folder. */
export function snippetMatches(s: Snippet, tokens: string[]): boolean {
  if (!tokens.length) return true;
  const h = [s.name, s.text, s.note, s.folder, ...s.variables.flatMap((v) => [v.name, v.value])].join('\n').toLowerCase();
  return tokens.every((t) => h.includes(t));
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The tree of folders and snippets. `include` filters snippets (the "This session" filter); while filtering or
 * searching, folders without matching snippets are left out.
 */
export function buildSnippetTree(snippets: Snippet[], folders: string[], tokens: string[], include?: (s: Snippet) => boolean): SnippetFolderNode {
  const root: SnippetFolderNode = { path: '', name: '', folders: [], snippets: [], count: 0 };
  const byPath = new Map<string, SnippetFolderNode>([['', root]]);
  const ensure = (path: string): SnippetFolderNode => {
    const p = normalizeFolder(path);
    const existing = byPath.get(p);
    if (existing) return existing;
    const idx = p.lastIndexOf('/');
    const parent = ensure(idx >= 0 ? p.slice(0, idx) : '');
    const node: SnippetFolderNode = { path: p, name: idx >= 0 ? p.slice(idx + 1) : p, folders: [], snippets: [], count: 0 };
    parent.folders.push(node);
    byPath.set(p, node);
    return node;
  };
  if (!tokens.length && !include) folders.forEach((f) => ensure(f));
  for (const s of snippets) if (snippetMatches(s, tokens) && (!include || include(s))) ensure(s.folder).snippets.push(s);
  const finalize = (n: SnippetFolderNode): number => {
    n.folders.sort((a, b) => collator.compare(a.name, b.name));
    n.snippets.sort((a, b) => collator.compare(a.name, b.name));
    n.count = n.snippets.length + n.folders.reduce((acc, f) => acc + finalize(f), 0);
    return n.count;
  };
  finalize(root);
  return root;
}

/** Visible rows in display order; `forceExpand` (searching, filtering) ignores collapsed folders. */
export function flattenSnippetTree(root: SnippetFolderNode, collapsed: ReadonlySet<string>, forceExpand = false): SnippetRow[] {
  const rows: SnippetRow[] = [];
  const walk = (n: SnippetFolderNode, depth: number) => {
    for (const f of n.folders) {
      const expanded = forceExpand || !collapsed.has(f.path);
      rows.push({ kind: 'folder', key: snippetFolderKey(f.path), depth, folder: f, expanded });
      if (expanded) walk(f, depth + 1);
    }
    for (const s of n.snippets) rows.push({ kind: 'snippet', key: snippetKey(s.id), depth, snippet: s });
  };
  walk(root, 0);
  return rows;
}

/** A name not taken in the folder: "Name", else "Name (2)", "Name (3)"… */
export function freeSnippetName(snippets: Snippet[], folder: string, name: string, exceptId?: string): string {
  const taken = new Set(snippets.filter((s) => s.folder === folder && s.id !== exceptId).map((s) => s.name.toLowerCase()));
  let n = name;
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name} (${i})`;
  return n;
}
