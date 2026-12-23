/**
 * Mock of the host's snippets store (native/src/store/Snippets.cpp): snippets.json in the mock's localStorage db.
 * Export writes through the mock save dialog (__mockSaved); import reads what it wrote at that path.
 * Session tags do not follow session changes here (the host's Store does that).
 */
import { normalizeFolder, normalizeSnippet } from '@shared/defaults';
import type { Snippet, SnippetImportResult } from '@shared/types';
import { mockDb, persistMock } from './core';
import type { MockContext } from './index';

const FORMAT = 'sshtermaq-snippets';

/** A few snippets so the preview's Snippets list has something; one tagged for the Production/Web folder. */
export function seedSnippets(): Snippet[] {
  const now = Date.now() - 86_400_000;
  const mk = (o: Partial<Snippet>) => normalizeSnippet({ createdAt: now, updatedAt: now, ...o });
  return [
    mk({ id: 'snip-disk', name: 'Disk usage', text: 'df -h' }),
    mk({ id: 'snip-load', name: 'Load and uptime', text: 'uptime' }),
    mk({
      id: 'snip-nginx',
      name: 'Restart nginx',
      text: 'sudo systemctl restart nginx\nsystemctl status nginx --no-pager',
      confirm: true,
      sessionFolders: ['Production/Web'],
      note: 'Asks first: it drops open connections.'
    }),
    mk({ id: 'snip-ps', name: 'Running containers', folder: 'Docker', text: 'docker ps' }),
    mk({ id: 'snip-logs', name: 'Container logs', folder: 'Docker', text: 'docker logs --tail {{?Lines:100}} -f {{?Container}}' })
  ];
}

function list(): Snippet[] {
  return (mockDb.snippets ??= seedSnippets());
}

function explicitFolders(): string[] {
  return (mockDb.snippetFolders ??= []);
}

function allFolders(): string[] {
  const set = new Set<string>();
  const add = (f: string) => {
    const parts = normalizeFolder(f).split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'));
  };
  explicitFolders().forEach(add);
  list().forEach((s) => add(s.folder));
  return [...set].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

const inside = (f: string, root: string) => f === root || f.startsWith(root + '/');
const reparent = (f: string, from: string, to: string) =>
  f === from ? to : f.startsWith(from + '/') ? (to ? to + f.slice(from.length) : f.slice(from.length + 1)) : f;

export function registerSnippetsMocks(ctx: MockContext): void {
  const changed = () => {
    persistMock();
    ctx.emit('snippets:onChanged');
  };
  const upsert = (raw: Snippet): Snippet => {
    const n = normalizeSnippet(raw);
    const now = Date.now();
    const i = list().findIndex((x) => x.id === n.id);
    n.createdAt = i >= 0 && list()[i].createdAt ? list()[i].createdAt : n.createdAt || now;
    n.updatedAt = now;
    if (i >= 0) list()[i] = n;
    else list().push(n);
    return n;
  };

  ctx.handle('snippets:list', () => ({ snippets: structuredClone(list()), folders: allFolders() }));
  ctx.handle('snippets:save', (s: Snippet) => {
    const n = upsert(s);
    changed();
    return structuredClone(n);
  });
  ctx.handle('snippets:saveMany', (items: Snippet[]) => {
    items.forEach(upsert);
    changed();
  });
  ctx.handle('snippets:delete', (ids: string[]) => {
    mockDb.snippets = list().filter((s) => !ids.includes(s.id));
    changed();
  });
  ctx.handle('snippets:createFolder', (p: string) => {
    const f = normalizeFolder(p);
    if (!f) throw new Error('Folder name is empty');
    if (!explicitFolders().includes(f)) explicitFolders().push(f);
    changed();
  });
  ctx.handle('snippets:renameFolder', (from: string, to: string) => {
    const a = normalizeFolder(from);
    const b = normalizeFolder(to);
    if (!b) throw new Error('New folder name is empty');
    if (inside(b, a) && a !== b) throw new Error('A folder cannot move into itself');
    mockDb.snippetFolders = [...new Set(explicitFolders().map((f) => reparent(f, a, b)).concat(explicitFolders().includes(a) ? [b] : []))];
    list().forEach((s) => (s.folder = reparent(s.folder, a, b)));
    changed();
  });
  ctx.handle('snippets:deleteFolder', (p: string, deleteSnippets: boolean) => {
    const a = normalizeFolder(p);
    const parent = a.includes('/') ? a.slice(0, a.lastIndexOf('/')) : '';
    mockDb.snippetFolders = explicitFolders()
      .filter((f) => f !== a && (!deleteSnippets || !inside(f, a)))
      .map((f) => reparent(f, a, parent));
    if (deleteSnippets) mockDb.snippets = list().filter((s) => !inside(s.folder, a));
    else list().forEach((s) => (s.folder = reparent(s.folder, a, parent)));
    changed();
  });

  ctx.handle('snippets:exportFile', async (ids: string[], path?: string) => {
    const items = list().filter((s) => !ids.length || ids.includes(s.id));
    if (!items.length) throw new Error('There are no snippets to export');
    const folders = ids.length ? [...new Set(items.map((s) => s.folder).filter(Boolean))] : allFolders();
    const content = JSON.stringify({ format: FORMAT, version: 1, exportedAt: Date.now(), snippets: items, folders }, null, 2);
    const saved = path ?? (await ctx.invoke<string | null>('dialog:saveTextFile', content, { title: 'Export snippets', defaultPath: 'sshtermaq-snippets.json' }));
    if (!saved) return null;
    if (path) (globalThis as unknown as { __mockSaved: { path: string; content: string }[] }).__mockSaved.push({ path, content });
    return { path: saved, count: items.length };
  });
  ctx.handle('snippets:importFile', async (path?: string) => {
    const file = path || (await ctx.invoke<string | null>('dialog:openFile', { title: 'Import snippets' }));
    if (!file) return null;
    const saved = (globalThis as unknown as { __mockSaved: { path: string; content: string }[] }).__mockSaved.filter((f) => f.path === file).pop();
    if (!saved) throw new Error(`Cannot read ${file}`);
    let doc: { format?: string; snippets?: unknown[]; folders?: unknown[] };
    try {
      doc = JSON.parse(saved.content);
    } catch {
      throw new Error('Not an SSHTermaq snippets file');
    }
    if (doc.format !== FORMAT || !Array.isArray(doc.snippets)) throw new Error('Not an SSHTermaq snippets file');
    const r: SnippetImportResult = { path: file, added: 0, renamed: 0, skipped: 0, shortcuts: [] };
    const key = (folder: string, name: string) => `${folder.toLowerCase()}|${name.toLowerCase()}`;
    const taken = new Set(list().map((s) => key(s.folder, s.name)));
    const sessionIds = new Set(mockDb.sessions.map((s) => s.id));
    for (const raw of doc.snippets) {
      const s = normalizeSnippet(raw);
      if (list().some((e) => key(e.folder, e.name) === key(s.folder, s.name) && e.text === s.text && JSON.stringify(e.variables) === JSON.stringify(s.variables))) {
        r.skipped++;
        continue;
      }
      if (taken.has(key(s.folder, s.name))) {
        const base = s.name;
        for (let n = 2; taken.has(key(s.folder, s.name)); n++) s.name = `${base} (${n})`;
        r.renamed++;
      }
      s.id = crypto.randomUUID();
      if (s.shortcut) r.shortcuts.push({ id: s.id, shortcut: s.shortcut });
      s.shortcut = '';
      s.createdAt = s.updatedAt = Date.now();
      s.sessionIds = s.sessionIds.filter((id) => sessionIds.has(id));
      taken.add(key(s.folder, s.name));
      list().push(s);
      r.added++;
    }
    for (const f of doc.folders ?? []) {
      const n = typeof f === 'string' ? normalizeFolder(f) : '';
      if (n && !explicitFolders().includes(n)) explicitFolders().push(n);
    }
    changed();
    return r;
  });
}
