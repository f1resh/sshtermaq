import { describe, expect, it } from 'vitest';
import { createDefaultSession, createSnippet } from '@shared/defaults';
import type { PaneState, TabState } from '@/store/workspace';
import {
  buildSnippetTree,
  fillSnippet,
  flattenSnippetTree,
  freeSnippetName,
  looksLikeSecret,
  placeholderContext,
  runBlocker,
  runTargets,
  snippetChunks,
  snippetParams,
  taggedFor
} from './snippetModel';

function pane(id: string, patch: Partial<PaneState> = {}): PaneState {
  return {
    id,
    tabId: 't1',
    kind: 'terminal',
    sessionId: null,
    session: createDefaultSession({ host: 'web-01.example.com', username: 'deploy', port: 2222, name: 'web-01' }),
    generation: 1,
    connId: `${id}#1`,
    status: 'connected',
    hasActivity: false,
    bell: false,
    ...patch
  };
}

const ctx = { host: 'h.example', user: 'root', port: '22', session: 'prod' };

describe('placeholders', () => {
  it('lists the asked values once each, with the first default', () => {
    expect(snippetParams('docker logs --tail {{?Lines:100}} -f {{?Container}} {{ ?Container : web }} {{host}} {{?}}')).toEqual([
      { name: 'Lines', defaultValue: '100' },
      { name: 'Container', defaultValue: 'web' }
    ]);
    expect(snippetParams('curl {{?URL:http://localhost:8080/a}}')).toEqual([{ name: 'URL', defaultValue: 'http://localhost:8080/a' }]);
    expect(snippetParams('echo {{host}}')).toEqual([]);
  });

  it('fills built-ins and asked values; unknown ones stay as written', () => {
    expect(fillSnippet('ssh {{user}}@{{host}} -p {{port}} # {{session}}', ctx, {})).toBe('ssh root@h.example -p 22 # prod');
    expect(fillSnippet('{{ HOST }}', ctx, {})).toBe('h.example');
    expect(fillSnippet('tail -n {{?Lines:50}} {{?File}}', ctx, { File: '/var/log/syslog' })).toBe('tail -n 50 /var/log/syslog');
    expect(fillSnippet('tail -n {{?Lines:50}}', ctx, { Lines: '7' })).toBe('tail -n 7');
    expect(fillSnippet('echo ${{ secrets.TOKEN }} {{nope}} {{}} {{?}}', ctx, {})).toBe('echo ${{ secrets.TOKEN }} {{nope}} {{}} {{?}}');
    expect(fillSnippet('{{user:admin}}', { ...ctx, user: '' }, {})).toBe('admin');
    expect(fillSnippet('{ {host} } {host}', ctx, {})).toBe('{ {host} } {host}');
  });

  it('takes the context from the pane session', () => {
    expect(placeholderContext(pane('a'))).toEqual({ host: 'web-01.example.com', user: 'deploy', port: '2222', session: 'web-01' });
    const local = pane('b', { session: createDefaultSession({ protocol: 'local', host: 'ignored', name: '', port: 0 }) });
    expect(placeholderContext(local).host).toBe('');
    expect(placeholderContext(local).port).toBe('');
  });
});

describe('what a run sends', () => {
  it('one write with Enter after each line, or one write per line with a pause', () => {
    expect(snippetChunks('uptime', true, false)).toEqual(['uptime\r']);
    expect(snippetChunks('a\r\nb\nc\n\n', true, false)).toEqual(['a\rb\rc\r']);
    expect(snippetChunks('a\nb', false, false)).toEqual(['a\rb']);
    expect(snippetChunks('a\nb\nc', true, true)).toEqual(['a\r', 'b\r', 'c\r']);
    expect(snippetChunks('a\nb', false, true)).toEqual(['a\r', 'b']);
    expect(snippetChunks('  indented\n', true, false)).toEqual(['  indented\r']);
    expect(snippetChunks('', false, false)).toEqual([]);
    expect(snippetChunks('\n', true, false)).toEqual(['\r']);
  });
});

describe('where a run goes', () => {
  const tab = (broadcast: boolean): TabState => ({
    id: 't1',
    activePaneId: 'a',
    broadcast,
    layout: {
      type: 'split',
      id: 's',
      direction: 'row',
      sizes: [1, 1, 1, 1],
      children: ['a', 'b', 'c', 'd'].map((paneId) => ({ type: 'pane' as const, paneId }))
    }
  });
  const panes = {
    a: pane('a'),
    b: pane('b'),
    c: pane('c', { status: 'connecting' }),
    d: pane('d', { session: createDefaultSession({ protocol: 'local' }), deferStart: true, status: 'idle' })
  };

  it('the active pane, every connected pane when broadcasting or asked to', () => {
    expect(runTargets(panes.a, tab(false), panes, false).map((p) => p.id)).toEqual(['a']);
    expect(runTargets(panes.a, tab(true), panes, false).map((p) => p.id)).toEqual(['a', 'b']);
    expect(runTargets(panes.a, tab(false), panes, true).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('says why it cannot run', () => {
    expect(runBlocker(undefined)).toMatch(/Open a terminal tab/);
    expect(runBlocker(pane('x'))).toBeNull();
    expect(runBlocker(pane('x', { kind: 'files' }))).toMatch(/file manager/);
    expect(runBlocker(pane('x', { deferStart: true, status: 'idle' }))).toMatch(/press Enter/);
    expect(runBlocker(pane('x', { status: 'authenticating' }))).toMatch(/still connecting/);
    expect(runBlocker(pane('x', { status: 'disconnected' }))).toMatch(/not connected/);
    expect(runBlocker(pane('x', { status: 'error' }))).toMatch(/not connected/);
  });
});

describe('session tags', () => {
  const s = createSnippet({ sessionIds: ['s1'], sessionFolders: ['Production'] });
  it('match the session or a folder it is in', () => {
    expect(taggedFor(s, 's1', '')).toBe(true);
    expect(taggedFor(s, 's2', 'Production')).toBe(true);
    expect(taggedFor(s, 's2', 'Production/Web')).toBe(true);
    expect(taggedFor(s, 's2', 'Production2')).toBe(false);
    expect(taggedFor(s, 's2', '')).toBe(false);
    expect(taggedFor(s, null, 'Production')).toBe(false);
  });
});

describe('password warning', () => {
  it.each([
    'mysql -u root -pSecret db',
    'sshpass -p hunter2 ssh host',
    'curl https://bob:hunter2@example.com/',
    'export PASSWORD=hunter2',
    'psql "password=x host=y"',
    'tool --password hunter2',
    'tool --token=abc'
  ])('warns for %s', (text) => expect(looksLikeSecret(text)).toBe(true));

  it.each([
    'ssh -p 2222 host',
    "perl -pe 's/a/b/' file",
    'mysql -u root -p db',
    'mysql -u root -p{{?Password}} db',
    'tool --password {{?Password}}',
    'passwd',
    'echo $PASSWORD',
    'git clone https://example.com/repo.git'
  ])('is quiet for %s', (text) => expect(looksLikeSecret(text)).toBe(false));
});

describe('tree', () => {
  const list = [
    createSnippet({ id: '1', name: 'Disk usage', text: 'df -h' }),
    createSnippet({ id: '2', name: 'logs 10', folder: 'Docker', text: 'docker logs', sessionFolders: ['Prod'] }),
    createSnippet({ id: '3', name: 'logs 9', folder: 'Docker', text: 'docker logs -f' }),
    createSnippet({ id: '4', name: 'Nested', folder: 'Docker/Compose', text: 'docker compose ps' })
  ];

  it('folders first, natural name order, empty folders kept', () => {
    const tree = buildSnippetTree(list, ['Docker', 'Empty'], []);
    const rows = flattenSnippetTree(tree, new Set());
    expect(rows.map((r) => (r.kind === 'folder' ? `[${r.folder.path}]` : r.snippet.name))).toEqual([
      '[Docker]',
      '[Docker/Compose]',
      'Nested',
      'logs 9',
      'logs 10',
      '[Empty]',
      'Disk usage'
    ]);
    expect(flattenSnippetTree(tree, new Set(['Docker'])).map((r) => r.key)).toEqual(['f:Docker', 'f:Empty', 'n:1']);
  });

  it('search and the tag filter drop empty folders and expand the rest', () => {
    const search = flattenSnippetTree(buildSnippetTree(list, ['Empty'], ['compose']), new Set(['Docker']), true);
    expect(search.map((r) => r.key)).toEqual(['f:Docker', 'f:Docker/Compose', 'n:4']);
    const tagged = buildSnippetTree(list, ['Empty'], [], (s) => taggedFor(s, 'x', 'Prod/Web'));
    expect(flattenSnippetTree(tagged, new Set(), true).map((r) => r.key)).toEqual(['f:Docker', 'n:2']);
    expect(tagged.count).toBe(1);
  });

  it('finds a free name in a folder', () => {
    expect(freeSnippetName(list, 'Docker', 'logs 9')).toBe('logs 9 (2)');
    expect(freeSnippetName(list, 'Docker', 'LOGS 9', '3')).toBe('LOGS 9');
    expect(freeSnippetName(list, '', 'Disk usage copy')).toBe('Disk usage copy');
  });
});
