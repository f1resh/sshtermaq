/**
 * Running snippets and the actions of the Snippets list (create, edit, duplicate, delete, folders, export / import).
 * What a run sends and where is decided by snippetModel.ts; this module asks for values, confirms, and writes.
 */
import { api } from '@/bridge/api';
import { toast } from '@/components/ui';
import { reportError } from '@/commands/actions';
import { useSessions, useSettings, useSnippets } from '@/store/data';
import { confirmDialog, confirmWithOption, inputDialog, useUi } from '@/store/ui';
import { getActivePane, useWorkspace, type PaneState } from '@/store/workspace';
import { terminalRegistry } from '@/terminal/registry';
import { createSnippet, normalizeFolder, sessionLabel } from '@shared/defaults';
import type { Snippet, SnippetImportResult } from '@shared/types';
import {
  fillSnippet,
  freeSnippetName,
  isSecretName,
  placeholderContext,
  runBlocker,
  runTargets,
  snippetChunks,
  snippetParams,
  type SnippetParam
} from './snippetModel';
import { assignImported } from './shortcuts';
import { snippetLanguage } from './syntax';

export interface RunOptions {
  /** Shift+click: no Enter after the last line. */
  insert?: boolean;
  /** Ctrl+click (⌘ on macOS): every connected terminal pane of the tab, once. */
  allPanes?: boolean;
  /** The pane to run in (default: the active pane). */
  paneId?: string;
}

/** The pane a run would go to now: the active pane of the active tab. */
export function runPane(): PaneState | undefined {
  return getActivePane();
}

/** Values typed for {{?Name}} (and variables without a value that ask) in this window, per snippet: offered again next time (never saved). */
const lastValues = new Map<string, Record<string, string>>();

/** Asks for the snippet's {{?Name}} values and its variables that ask in one dialog; null when cancelled. */
export function askSnippetValues(snippet: Snippet, params: SnippetParam[], confirmLabel: string): Promise<Record<string, string> | null> {
  const last = lastValues.get(snippet.id) ?? {};
  return new Promise((resolve) => {
    let done = false;
    const unsub = useUi.subscribe((s) => {
      if (!done && s.dialog?.type !== 'snippetValues') {
        done = true;
        unsub();
        resolve(null);
      }
    });
    useUi.getState().openDialog({
      type: 'snippetValues',
      title: snippet.name,
      confirmLabel,
      fields: params.map((p) => {
        const secret = isSecretName(p.name);
        return { name: p.name, secret, value: secret || p.preset ? p.defaultValue : (last[p.name] ?? p.defaultValue) };
      }),
      onSubmit: (values) => {
        done = true;
        unsub();
        lastValues.set(
          snippet.id,
          Object.fromEntries(Object.entries(values).filter(([name]) => !isSecretName(name)))
        );
        resolve(values);
      }
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs a snippet: asks for its values, shows it first when it asks to, then types it into the pane (broadcast
 * applies) or all panes of the tab. Returns false when it did not run (cancelled, or the pane can't take it).
 */
export async function runSnippet(snippet: Snippet, opts: RunOptions = {}): Promise<boolean> {
  const paneNow = () => (opts.paneId ? useWorkspace.getState().panes[opts.paneId] : runPane());
  const pane = paneNow();
  const blocker = runBlocker(pane);
  if (blocker || !pane) {
    toast.info(`Can't run "${snippet.name}"`, blocker ?? undefined);
    return false;
  }
  const enter = snippet.enter && !opts.insert;
  const verb = enter ? 'Run' : 'Insert';
  const ctx = placeholderContext(pane);
  const params = snippetParams(snippet.text, snippet.variables, ctx);
  let values: Record<string, string> = {};
  if (params.length) {
    const asked = await askSnippetValues(snippet, params, snippet.confirm ? 'Next' : verb);
    if (!asked) return false;
    values = asked;
  }
  const text = fillSnippet(snippet.text, ctx, values, snippet.variables);
  if (snippet.confirm) {
    const ws = useWorkspace.getState();
    const targets = runTargets(pane, ws.tabs.find((t) => t.id === pane.tabId), ws.panes, !!opts.allPanes);
    const where = targets.length > 1 ? `${targets.length} panes of this tab` : 'this terminal';
    const lines = snippetChunks(text, true, true).length;
    const ok = await confirmDialog({
      title: `${verb} "${snippet.name}"?`,
      message: enter
        ? `${lines > 1 ? 'Each line is' : 'This is'} typed into ${where}, followed by Enter:`
        : `This is typed into ${where}; Enter is not pressed after the last line:`,
      details: text,
      detailsSyntax: (useSettings.getState().settings.appearance.highlightSnippets && snippetLanguage(snippet, [pane.session])) || undefined,
      confirmLabel: verb
    });
    if (!ok) return false;
  }
  // Dialogs take time: the pane may have closed or disconnected meanwhile.
  const target = paneNow();
  const late = target?.id === pane.id ? runBlocker(target) : 'The terminal was closed';
  if (late || !target) {
    toast.info(`Can't run "${snippet.name}"`, late ?? undefined);
    return false;
  }
  const chunks = snippetChunks(text, enter, snippet.pauseEnabled);
  for (let i = 0; i < chunks.length; i++) {
    const ws = useWorkspace.getState();
    const now = ws.panes[target.id];
    if (!now || now.status !== 'connected') break;
    const targets = runTargets(now, ws.tabs.find((t) => t.id === now.tabId), ws.panes, !!opts.allPanes);
    for (const p of targets) {
      api.conn.write(p.connId, chunks[i]);
      terminalRegistry.get(p.id)?.scrollToBottom();
    }
    if (i === 0) {
      // Now, and again after a frame: a dialog that just closed gives focus back to what had it before (the list).
      const focus = () => terminalRegistry.get(target.id)?.focus();
      focus();
      requestAnimationFrame(focus);
    }
    if (snippet.pauseEnabled && i < chunks.length - 1) await sleep(snippet.pauseMs);
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Editing                                                                     */
/* -------------------------------------------------------------------------- */

/** Opens the editor for a new snippet; `draft` prefills it (folder, text, session tags). */
export function newSnippet(draft: Partial<Snippet> = {}): void {
  useUi.getState().openDialog({ type: 'snippetEditor', draft });
}

export function editSnippet(id: string): void {
  useUi.getState().openDialog({ type: 'snippetEditor', snippetId: id });
}

/** "Save as snippet…" from a terminal's selection. */
export function snippetFromSelection(text: string): void {
  const body = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (!body) return;
  useUi.getState().setSidebarView('snippets');
  newSnippet({ text: body });
}

/** New snippet tagged for a saved session or a session folder. */
export function newSnippetFor(tag: { sessionId?: string; sessionFolder?: string }): void {
  newSnippet({
    sessionIds: tag.sessionId ? [tag.sessionId] : [],
    sessionFolders: tag.sessionFolder ? [normalizeFolder(tag.sessionFolder)] : []
  });
}

export async function saveSnippet(s: Snippet): Promise<Snippet | null> {
  try {
    return await api.snippets.save(s);
  } catch (e) {
    reportError('Could not save the snippet', e);
    return null;
  }
}

export async function duplicateSnippet(s: Snippet): Promise<void> {
  const all = useSnippets.getState().snippets;
  await saveSnippet(createSnippet({ ...s, id: '', shortcut: '', createdAt: 0, updatedAt: 0, name: freeSnippetName(all, s.folder, `${s.name} copy`) }));
}

export async function deleteSnippets(list: Snippet[]): Promise<void> {
  if (!list.length) return;
  const ok = await confirmDialog({
    title: list.length === 1 ? 'Delete snippet?' : `Delete ${list.length} snippets?`,
    message: list.length === 1 ? `"${list[0].name}" will be deleted.` : `${list.map((s) => `"${s.name}"`).join(', ')} will be deleted.`,
    confirmLabel: 'Delete',
    danger: true
  });
  if (!ok) return;
  try {
    await api.snippets.delete(list.map((s) => s.id));
  } catch (e) {
    reportError('Could not delete', e);
  }
}

export async function moveSnippets(list: Snippet[], folder: string): Promise<void> {
  const target = normalizeFolder(folder);
  const moving = list.filter((s) => s.folder !== target);
  if (!moving.length) return;
  try {
    await api.snippets.saveMany(moving.map((s) => ({ ...s, folder: target })));
  } catch (e) {
    reportError('Could not move', e);
  }
}

const validFolderName = (v: string) => (!v.trim() ? 'Enter a name' : v.includes('/') ? 'A name cannot contain "/"' : null);

/** Asks for a name and creates the folder (inside `parent`); its path, or null when cancelled. */
export async function createSnippetFolder(parent = ''): Promise<string | null> {
  const name = await inputDialog({ title: 'New folder', label: parent ? `Folder name (in ${parent})` : 'Folder name', confirmLabel: 'Create', validate: validFolderName });
  if (name === null) return null;
  const path = normalizeFolder(parent ? `${parent}/${name}` : name);
  try {
    await api.snippets.createFolder(path);
    return path;
  } catch (e) {
    reportError('Could not create the folder', e);
    return null;
  }
}

export async function renameSnippetFolder(path: string): Promise<void> {
  const i = path.lastIndexOf('/');
  const parent = i >= 0 ? path.slice(0, i) : '';
  const name = await inputDialog({ title: 'Rename folder', label: 'Folder name', initial: path.slice(i + 1), confirmLabel: 'Rename', validate: validFolderName });
  if (name === null) return;
  const to = normalizeFolder(parent ? `${parent}/${name}` : name);
  if (to === path) return;
  try {
    await api.snippets.renameFolder(path, to);
  } catch (e) {
    reportError('Could not rename the folder', e);
  }
}

/** Moves a folder (with everything in it) into `target` ('' = top level). */
export async function moveSnippetFolder(path: string, target: string): Promise<void> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const to = normalizeFolder(target ? `${target}/${name}` : name);
  if (to === path) return;
  try {
    await api.snippets.renameFolder(path, to);
  } catch (e) {
    reportError('Could not move the folder', e);
  }
}

export async function deleteSnippetFolder(path: string): Promise<void> {
  const inside = useSnippets.getState().snippets.filter((s) => s.folder === path || s.folder.startsWith(path + '/'));
  if (!inside.length) {
    try {
      await api.snippets.deleteFolder(path, false);
    } catch (e) {
      reportError('Could not delete the folder', e);
    }
    return;
  }
  const r = await confirmWithOption({
    title: 'Delete folder?',
    message: `"${path}" holds ${inside.length} snippet${inside.length === 1 ? '' : 's'}. Without the option below they move up one level.`,
    option: `Delete the ${inside.length} snippet${inside.length === 1 ? '' : 's'} too`,
    confirmLabel: 'Delete folder',
    danger: true
  });
  if (!r.ok) return;
  try {
    await api.snippets.deleteFolder(path, r.checked);
  } catch (e) {
    reportError('Could not delete the folder', e);
  }
}

/* -------------------------------------------------------------------------- */
/* Export / import                                                             */
/* -------------------------------------------------------------------------- */

/** Writes the snippets (all when ids is empty) to a file the user picks. */
export async function exportSnippets(ids: string[] = []): Promise<void> {
  try {
    const r = await api.snippets.exportFile(ids);
    if (r) toast.success(`Exported ${r.count} snippet${r.count === 1 ? '' : 's'}`, r.path);
  } catch (e) {
    reportError('Could not export', e);
  }
}

/** Gives imported snippets their shortcuts, as far as they are free here; how many were not. */
async function keepShortcuts(wanted: SnippetImportResult['shortcuts']): Promise<number> {
  if (!wanted.length) return 0;
  const { snippets } = await api.snippets.list();
  const { assigned, dropped } = assignImported(wanted, { bindings: useSettings.getState().settings.keybindings, snippets });
  if (assigned.size) await api.snippets.saveMany(snippets.filter((s) => assigned.has(s.id)).map((s) => ({ ...s, shortcut: assigned.get(s.id) ?? '' })));
  return dropped;
}

export async function importSnippets(): Promise<void> {
  try {
    const r = await api.snippets.importFile();
    if (!r) return;
    const dropped = await keepShortcuts(r.shortcuts);
    const parts = [
      r.renamed ? `${r.renamed} renamed: a snippet of that name was already there` : '',
      r.skipped ? `${r.skipped} skipped: already here` : '',
      dropped ? `${dropped} without ${dropped === 1 ? 'its shortcut' : 'their shortcuts'}: not free here` : ''
    ].filter(Boolean);
    toast.success(`Imported ${r.added} snippet${r.added === 1 ? '' : 's'}`, parts.join('; ') || undefined);
    useUi.getState().setSidebarView('snippets');
  } catch (e) {
    reportError('Could not import', e);
  }
}

/** Names of the sessions and session folders a snippet is tagged for (unknown session ids left out). */
export function tagLabels(s: Snippet): string[] {
  const { byId } = useSessions.getState();
  return [
    ...s.sessionFolders.map((f) => `${f.split('/').join(' / ')} (folder)`),
    ...s.sessionIds.map((id) => byId(id)).filter((x) => !!x).map((x) => sessionLabel(x))
  ];
}
