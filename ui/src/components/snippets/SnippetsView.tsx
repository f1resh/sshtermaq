/**
 * The sidebar's Snippets list: search (name, text, note), the "This session" filter (snippets tagged for the active
 * tab's saved session), one tree of the snippets' own folders with drag & drop, keyboard navigation and context
 * menus. Click runs a snippet in the active pane, Shift+click inserts it without Enter, Ctrl+click (⌘ on macOS) runs
 * it in every pane of the tab. A row's arrow shows the snippet's whole text under it (SnippetText); neither runs it.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  ChevronRight,
  ChevronsDownUp,
  Columns2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Play,
  Plus,
  Search,
  SquareChevronRight,
  Tag,
  TextCursorInput,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { Button, IconButton, Kbd, cx, showContextMenu, type MenuItem } from '@/components/ui';
import { formatChord, normalizeChord } from '@/commands/chords';
import { api } from '@/bridge/api';
import { Highlight } from '@/components/layout/sessionVisuals';
import { useSessions, useSettings, useSnippets } from '@/store/data';
import { useUi } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { sessionLabel } from '@shared/defaults';
import { isMac } from '@shared/platform';
import type { Snippet } from '@shared/types';
import { searchTokens } from '@/components/sidebar/tree';
import {
  createSnippetFolder,
  deleteSnippetFolder,
  deleteSnippets,
  duplicateSnippet,
  editSnippet,
  exportSnippets,
  importSnippets,
  moveSnippetFolder,
  moveSnippets,
  newSnippet,
  renameSnippetFolder,
  runSnippet,
  tagLabels
} from './runSnippet';
import {
  buildSnippetTree,
  flattenSnippetTree,
  isSecretName,
  isTagged,
  runBlocker,
  snippetFolderKey,
  taggedFor,
  variableRows,
  type SnippetRow
} from './snippetModel';
import { snippetLanguage, taggedSessions } from './syntax';
import { SyntaxText } from './SyntaxText';
import { initSnippetsViewState, useOpenedSnippets, useSnippetFolders } from './viewState';
import './snippets.css';

const SNIPPET_MIME = 'application/x-sshtermaq-snippet';
const FOLDER_MIME = 'application/x-sshtermaq-snippet-folder';
const ALL_PANES_KEY = isMac ? '⌘' : 'Ctrl';

const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const within = (folder: string, root: string) => folder === root || folder.startsWith(root + '/');

/* -------------------------------------------------------------------------- */
/* Menus                                                                       */
/* -------------------------------------------------------------------------- */

function moveToItems(onPick: (folder: string) => void, exclude?: (f: string) => boolean): MenuItem[] {
  const folders = useSnippets.getState().folders.filter((f) => !exclude?.(f));
  return [
    { label: '(Top level)', icon: <FolderInput size={14} />, onClick: () => onPick('') },
    ...(folders.length ? [{ type: 'separator' } as MenuItem] : []),
    ...folders.slice(0, 40).map((f): MenuItem => ({ label: f.split('/').join(' / '), icon: <Folder size={14} />, onClick: () => onPick(f) })),
    { type: 'separator' },
    {
      label: 'New folder…',
      icon: <FolderPlus size={14} />,
      onClick: () =>
        void createSnippetFolder().then((p) => {
          if (p !== null) onPick(p);
        })
    }
  ];
}

/** Shows or hides a snippet's text under its row; what opens is scrolled into view. */
function showText(id: string, show: boolean): void {
  useOpenedSnippets.getState().setOpened(id, show);
  if (show) requestAnimationFrame(() => document.getElementById(`snippet-text-${id}`)?.scrollIntoView({ block: 'nearest' }));
}

function snippetMenu(s: Snippet, blocker: string | null): MenuItem[] {
  const opened = useOpenedSnippets.getState().opened.has(s.id);
  return [
    { label: s.enter ? 'Run' : 'Insert', icon: <Play size={14} />, shortcut: 'Enter', disabled: !!blocker, onClick: () => void runSnippet(s) },
    ...(s.enter
      ? [{ label: 'Insert without Enter', icon: <TextCursorInput size={14} />, shortcut: 'Shift+Enter', disabled: !!blocker, onClick: () => void runSnippet(s, { insert: true }) }]
      : []),
    { label: 'Run in all panes of the tab', icon: <Columns2 size={14} />, shortcut: `${ALL_PANES_KEY}+Enter`, disabled: !!blocker, onClick: () => void runSnippet(s, { allPanes: true }) },
    { type: 'separator' },
    {
      label: opened ? 'Hide text' : 'Show text',
      icon: opened ? <EyeOff size={14} /> : <Eye size={14} />,
      shortcut: opened ? '←' : '→',
      onClick: () => showText(s.id, !opened)
    },
    { label: 'Edit…', icon: <Pencil size={14} />, shortcut: 'F2', onClick: () => editSnippet(s.id) },
    { label: 'Duplicate', icon: <Copy size={14} />, onClick: () => void duplicateSnippet(s) },
    { label: 'Move to folder', icon: <FolderInput size={14} />, submenu: moveToItems((f) => void moveSnippets([s], f), (f) => f === s.folder) },
    { label: 'Export…', icon: <Upload size={14} />, onClick: () => void exportSnippets([s.id]) },
    { type: 'separator' },
    { label: 'Delete', icon: <Trash2 size={14} />, shortcut: 'Del', danger: true, onClick: () => void deleteSnippets([s]) }
  ];
}

function folderMenu(path: string): MenuItem[] {
  const inside = useSnippets.getState().snippets.filter((s) => within(s.folder, path));
  return [
    { label: 'New snippet here…', icon: <Plus size={14} />, onClick: () => newSnippet({ folder: path }) },
    { label: 'New folder…', icon: <FolderPlus size={14} />, onClick: () => void createSnippetFolder(path) },
    { type: 'separator' },
    { label: 'Rename…', icon: <Pencil size={14} />, shortcut: 'F2', onClick: () => void renameSnippetFolder(path) },
    { label: 'Move to', icon: <FolderInput size={14} />, submenu: moveToItems((f) => void moveSnippetFolder(path, f), (f) => within(f, path) || f === parentOf(path)) },
    {
      label: `Export ${inside.length} snippet${inside.length === 1 ? '' : 's'}…`,
      icon: <Upload size={14} />,
      disabled: !inside.length,
      onClick: () => void exportSnippets(inside.map((s) => s.id))
    },
    { type: 'separator' },
    { label: 'Delete…', icon: <Trash2 size={14} />, shortcut: 'Del', danger: true, onClick: () => void deleteSnippetFolder(path) }
  ];
}

function rootMenu(): MenuItem[] {
  const any = useSnippets.getState().snippets.length > 0;
  return [
    { label: 'New snippet…', icon: <Plus size={14} />, onClick: () => newSnippet() },
    { label: 'New folder…', icon: <FolderPlus size={14} />, onClick: () => void createSnippetFolder() },
    { type: 'separator' },
    { label: 'Import snippets…', icon: <Download size={14} />, onClick: () => void importSnippets() },
    { label: 'Export all snippets…', icon: <Upload size={14} />, disabled: !any, onClick: () => void exportSnippets() }
  ];
}

/* -------------------------------------------------------------------------- */
/* The active tab                                                              */
/* -------------------------------------------------------------------------- */

interface ActiveTarget {
  /** Why snippets can't run now (null: they can). */
  blocker: string | null;
  /** The active pane's saved session (null: none, quick connect or local). */
  sessionId: string | null;
  sessionFolder: string;
  sessionName: string;
}

function useActiveTarget(): ActiveTarget {
  const pane = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? s.panes[tab.activePaneId] : undefined;
  });
  const saved = useSessions((s) => (pane?.sessionId ? s.byId(pane.sessionId) : undefined));
  return {
    blocker: runBlocker(pane),
    sessionId: saved ? saved.id : null,
    sessionFolder: saved?.folder ?? '',
    sessionName: saved ? sessionLabel(saved) : ''
  };
}

/* -------------------------------------------------------------------------- */
/* Header actions (in the sidebar's header)                                     */
/* -------------------------------------------------------------------------- */

export function SnippetsHeaderActions() {
  const folders = useSnippets((s) => s.folders);
  const setAll = useSnippetFolders((s) => s.setAll);
  const anyOpened = useOpenedSnippets((s) => s.opened.size > 0);
  const collapseAll = () => {
    setAll(folders);
    useOpenedSnippets.getState().closeAll();
  };
  return (
    <>
      <IconButton size="sm" label="New folder" onClick={() => void createSnippetFolder()}>
        <FolderPlus size={15} />
      </IconButton>
      <IconButton size="sm" label="Collapse all" onClick={collapseAll} disabled={!folders.length && !anyOpened}>
        <ChevronsDownUp size={15} />
      </IconButton>
      <IconButton size="sm" label="New snippet" onClick={() => newSnippet()}>
        <Plus size={16} />
      </IconButton>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* List                                                                        */
/* -------------------------------------------------------------------------- */

export function SnippetsView() {
  useEffect(initSnippetsViewState, []);
  const snippets = useSnippets((s) => s.snippets);
  const folders = useSnippets((s) => s.folders);
  const loaded = useSnippets((s) => s.loaded);
  const filter = useUi((s) => s.snippetsFilter);
  const setFilter = useUi((s) => s.setSnippetsFilter);
  const onlySession = useUi((s) => s.snippetsOnlySession);
  const setOnlySession = useUi((s) => s.setSnippetsOnlySession);
  const collapsed = useSnippetFolders((s) => s.collapsed);
  const setCollapsed = useSnippetFolders((s) => s.setCollapsed);
  const opened = useOpenedSnippets((s) => s.opened);
  const target = useActiveTarget();
  const [selected, setSelected] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const tokens = useMemo(() => searchTokens(filter), [filter]);
  const include = useMemo(
    () => (onlySession ? (s: Snippet) => taggedFor(s, target.sessionId, target.sessionFolder) : undefined),
    [onlySession, target.sessionId, target.sessionFolder]
  );
  const tree = useMemo(() => buildSnippetTree(snippets, folders, tokens, include), [snippets, folders, tokens, include]);
  const rows = useMemo(() => flattenSnippetTree(tree, collapsed, tokens.length > 0 || !!include), [tree, collapsed, tokens, include]);

  useEffect(() => {
    if (selected && !rows.some((r) => r.key === selected)) setSelected(null);
  }, [rows, selected]);
  useEffect(() => {
    if (selected) treeRef.current?.querySelector(`[data-key="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  /* ---- running ---- */
  const run = (s: Snippet, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
    void runSnippet(s, { insert: e.shiftKey, allPanes: isMac ? e.metaKey : e.ctrlKey });

  /* ---- drag & drop ---- */
  const canDrop = (e: DragEvent) => e.dataTransfer.types.includes(SNIPPET_MIME) || e.dataTransfer.types.includes(FOLDER_MIME);
  const onDragOver = (e: DragEvent, folder: string) => {
    if (!canDrop(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const key = snippetFolderKey(folder);
    if (dropTarget !== key) setDropTarget(key);
  };
  const onDrop = (e: DragEvent, folder: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const id = e.dataTransfer.getData(SNIPPET_MIME);
    const path = e.dataTransfer.getData(FOLDER_MIME);
    if (id) {
      const s = useSnippets.getState().byId(id);
      if (s) void moveSnippets([s], folder);
    } else if (path && !within(folder, path)) {
      void moveSnippetFolder(path, folder);
      if (folder) setCollapsed(folder, false);
    }
  };

  /* ---- keyboard ---- */
  const onTreeKeyDown = (e: ReactKeyboardEvent) => {
    // Keys in an opened text (scrolling, copying) are its own.
    if (!rows.length || e.target !== e.currentTarget) return;
    const i = selected ? rows.findIndex((r) => r.key === selected) : -1;
    const row = i >= 0 ? rows[i] : undefined;
    const select = (idx: number) => setSelected(rows[Math.max(0, Math.min(rows.length - 1, idx))].key);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        select(i + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (i <= 0) searchRef.current?.focus();
        else select(i - 1);
        break;
      case 'Home':
        e.preventDefault();
        select(0);
        break;
      case 'End':
        e.preventDefault();
        select(rows.length - 1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (row?.kind === 'folder') {
          if (!row.expanded) setCollapsed(row.folder.path, false);
          else select(i + 1);
        } else if (row) showText(row.snippet.id, true);
        break;
      case 'ArrowLeft': {
        e.preventDefault();
        if (row?.kind === 'folder' && row.expanded && !tokens.length && !include) setCollapsed(row.folder.path, true);
        else if (row?.kind === 'snippet' && opened.has(row.snippet.id)) showText(row.snippet.id, false);
        else if (row) {
          const parent = row.kind === 'folder' ? parentOf(row.folder.path) : row.snippet.folder;
          if (parent) setSelected(snippetFolderKey(parent));
        }
        break;
      }
      case 'Enter':
        e.preventDefault();
        if (row?.kind === 'snippet') run(row.snippet, e);
        else if (row?.kind === 'folder' && !tokens.length && !include) setCollapsed(row.folder.path, row.expanded);
        break;
      case 'F2':
        e.preventDefault();
        if (row?.kind === 'snippet') editSnippet(row.snippet.id);
        else if (row?.kind === 'folder') void renameSnippetFolder(row.folder.path);
        break;
      case 'Delete':
        e.preventDefault();
        if (row?.kind === 'snippet') void deleteSnippets([row.snippet]);
        else if (row?.kind === 'folder') void deleteSnippetFolder(row.folder.path);
        break;
      case 'ContextMenu':
      case 'F10': {
        if (e.key === 'F10' && !e.shiftKey) return;
        e.preventDefault();
        const el = treeRef.current?.querySelector(`[data-key="${CSS.escape(selected ?? '')}"]`);
        const r = el?.getBoundingClientRect();
        if (row && r) showContextMenu(r.left + 24, r.bottom, row.kind === 'snippet' ? snippetMenu(row.snippet, target.blocker) : folderMenu(row.folder.path));
        break;
      }
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) searchRef.current?.focus();
    }
  };

  const empty = loaded && snippets.length === 0 && folders.length === 0;
  const filterLabel = target.sessionId
    ? `Only snippets tagged for ${target.sessionName}`
    : 'Only snippets tagged for the active tab’s session (this tab has no saved session)';

  return (
    <>
      <div className="snippets__search-row">
        <div className="sidebar__search">
          <Search size={14} className="sidebar__search-icon" />
          <input
            ref={searchRef}
            className="sidebar__search-input"
            value={filter}
            placeholder="Search snippets"
            aria-label="Search snippets"
            spellCheck={false}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (filter) {
                  e.stopPropagation();
                  setFilter('');
                } else searchRef.current?.blur();
              } else if (e.key === 'ArrowDown' || (e.key === 'Enter' && rows.length)) {
                e.preventDefault();
                const first = rows.find((r) => r.kind === 'snippet') ?? rows[0];
                if (e.key === 'Enter' && tokens.length && first?.kind === 'snippet') {
                  run(first.snippet, e);
                  return;
                }
                if (first) setSelected(first.key);
                treeRef.current?.focus();
              }
            }}
          />
          {filter && (
            <button className="sidebar__search-clear" aria-label="Clear search" title="Clear" onClick={() => setFilter('')}>
              <X size={13} />
            </button>
          )}
        </div>
        <IconButton
          size="sm"
          label={filterLabel}
          pressed={onlySession}
          className={cx('snippets__filter', onlySession && 'snippets__filter--on')}
          onClick={() => setOnlySession(!onlySession)}
        >
          <Tag size={14} />
        </IconButton>
      </div>

      <div
        ref={treeRef}
        className={cx('sidebar__tree', dropTarget === snippetFolderKey('') && 'sidebar__tree--drop')}
        role="tree"
        aria-label="Snippets"
        tabIndex={0}
        aria-activedescendant={selected ? `snippet-row-${selected}` : undefined}
        onKeyDown={onTreeKeyDown}
        onFocus={() => {
          if (!selected && rows.length) setSelected(rows[0].key);
        }}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('.tree-row')) return;
          e.preventDefault();
          showContextMenu(e.clientX, e.clientY, rootMenu());
        }}
        onDragOver={(e) => onDragOver(e, '')}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null);
        }}
        onDrop={(e) => onDrop(e, '')}
      >
        {rows.map((row) => (
          <Fragment key={row.key}>
            <SnippetTreeRow
              row={row}
              tokens={tokens}
              selected={selected === row.key}
              opened={row.kind === 'snippet' && opened.has(row.snippet.id)}
              dropTarget={dropTarget}
              target={target}
              onSelect={() => setSelected(row.key)}
              onToggle={(path, expanded) => !tokens.length && !include && setCollapsed(path, expanded)}
              onRun={run}
              onDragOver={onDragOver}
              onDrop={onDrop}
              onDragEnd={() => setDropTarget(null)}
            />
            {row.kind === 'snippet' && opened.has(row.snippet.id) && (
              <SnippetText
                snippet={row.snippet}
                depth={row.depth}
                onSelect={() => setSelected(row.key)}
                onMenu={(x, y, copy) => showContextMenu(x, y, [copy, { type: 'separator' }, ...snippetMenu(row.snippet, target.blocker)])}
                onDragOver={(e) => onDragOver(e, row.snippet.folder)}
                onDrop={(e) => onDrop(e, row.snippet.folder)}
              />
            )}
          </Fragment>
        ))}

        {empty && (
          <div className="sidebar__empty">
            <div className="sidebar__empty-icon">
              <SquareChevronRight size={28} strokeWidth={1.5} />
            </div>
            <div className="sidebar__empty-title">No snippets yet</div>
            <div className="sidebar__empty-text">Save the commands you type often, then run them in the active terminal with one click.</div>
            <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => newSnippet()}>
              New snippet
            </Button>
            <Button size="sm" icon={<Download size={14} />} onClick={() => void importSnippets()}>
              Import snippets
            </Button>
          </div>
        )}
        {!empty && rows.length === 0 && (
          <div className="sidebar__empty sidebar__empty--search">
            {tokens.length > 0 ? <Search size={20} strokeWidth={1.5} /> : <Tag size={20} strokeWidth={1.5} />}
            <div className="sidebar__empty-text">
              {tokens.length > 0
                ? `No snippets match “${filter}”${include ? ' among the tagged ones' : ''}.`
                : target.sessionId
                  ? `No snippets are tagged for ${target.sessionName}. Tag one under “Sessions” in its editor.`
                  : 'The active tab has no saved session, so no snippets are tagged for it.'}
            </div>
            {include && (
              <Button size="sm" variant="ghost" onClick={() => setOnlySession(false)}>
                Show all snippets
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Row                                                                         */
/* -------------------------------------------------------------------------- */

interface RowProps {
  row: SnippetRow;
  tokens: string[];
  selected: boolean;
  /** A snippet: its text is shown under the row. */
  opened: boolean;
  dropTarget: string | null;
  target: ActiveTarget;
  onSelect: () => void;
  onToggle: (path: string, collapse: boolean) => void;
  onRun: (s: Snippet, e: ReactMouseEvent) => void;
  onDragOver: (e: DragEvent, folder: string) => void;
  onDrop: (e: DragEvent, folder: string) => void;
  onDragEnd: () => void;
}

/** The first non-empty line of the text, for the row. */
const firstLine = (text: string) => text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';

function SnippetTreeRow(p: RowProps) {
  const { row, tokens, selected, opened, target } = p;

  if (row.kind === 'folder') {
    const f = row.folder;
    return (
      <div
        id={`snippet-row-${row.key}`}
        data-key={row.key}
        role="treeitem"
        aria-expanded={row.expanded}
        aria-selected={selected}
        aria-level={row.depth + 1}
        className={cx('tree-row tree-row--folder', selected && 'tree-row--selected', p.dropTarget === row.key && 'tree-row--drop')}
        style={{ paddingLeft: 8 + row.depth * 14 }}
        draggable
        onMouseDown={p.onSelect}
        onClick={() => p.onToggle(f.path, row.expanded)}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onSelect();
          showContextMenu(e.clientX, e.clientY, folderMenu(f.path));
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData(FOLDER_MIME, f.path);
          e.dataTransfer.setData('text/plain', f.path);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => p.onDragOver(e, f.path)}
        onDrop={(e) => p.onDrop(e, f.path)}
        onDragEnd={p.onDragEnd}
        title={f.path}
      >
        <ChevronRight size={14} className={cx('tree-row__chevron', row.expanded && 'tree-row__chevron--open')} />
        {row.expanded ? <FolderOpen size={15} className="tree-row__folder-icon" /> : <Folder size={15} className="tree-row__folder-icon" />}
        <span className="tree-row__name">
          <Highlight text={f.name} tokens={tokens} />
        </span>
        <span className="tree-row__count">{f.count}</span>
      </div>
    );
  }

  const s = row.snippet;
  const line = firstLine(s.text);
  const shortcut = formatChord(normalizeChord(s.shortcut));
  const tagged = isTagged(s);
  const forThis = tagged && taggedFor(s, target.sessionId, target.sessionFolder);
  const tags = tagged ? tagLabels(s) : [];
  const preview = s.text.split(/\r?\n/).slice(0, 8).join('\n') + (s.text.split(/\r?\n/).length > 8 ? '\n…' : '');
  const title = [
    s.name,
    preview,
    s.note,
    shortcut ? `Shortcut: ${shortcut}` : '',
    tags.length ? `Tagged for: ${tags.join(', ')}` : '',
    target.blocker ?? `Click: ${s.enter ? 'run' : 'insert'} · Shift+click: insert without Enter · ${ALL_PANES_KEY}+click: all panes of the tab`
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <div
      id={`snippet-row-${row.key}`}
      data-key={row.key}
      role="treeitem"
      aria-expanded={opened}
      aria-selected={selected}
      aria-level={row.depth + 1}
      className={cx('tree-row tree-row--snippet', selected && 'tree-row--selected', target.blocker && 'tree-row--blocked')}
      style={{ paddingLeft: 8 + row.depth * 14 }}
      draggable
      onMouseDown={p.onSelect}
      onClick={(e) => p.onRun(s, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onSelect();
        showContextMenu(e.clientX, e.clientY, snippetMenu(s, target.blocker));
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(SNIPPET_MIME, s.id);
        e.dataTransfer.setData('text/plain', s.text);
        e.dataTransfer.effectAllowed = 'copyMove';
      }}
      onDragOver={(e) => p.onDragOver(e, s.folder)}
      onDrop={(e) => p.onDrop(e, s.folder)}
      onDragEnd={p.onDragEnd}
      title={title}
    >
      {/* For the mouse; the row itself is what the keyboard and screen readers open (→, aria-expanded). */}
      <span
        className="snippets__arrow"
        aria-hidden="true"
        title={opened ? 'Hide text' : 'Show text'}
        onClick={(e) => {
          e.stopPropagation();
          showText(s.id, !opened);
        }}
      >
        <ChevronRight size={14} className={cx('tree-row__chevron', opened && 'tree-row__chevron--open')} />
      </span>
      <span className="tree-row__proto">{s.enter ? <SquareChevronRight size={14} /> : <TextCursorInput size={14} />}</span>
      <span className="tree-row__name">
        <Highlight text={s.name} tokens={tokens} />
      </span>
      {line && line !== s.name && (
        <span className="tree-row__sub snippets__line">
          <Highlight text={line} tokens={tokens} />
        </span>
      )}
      {shortcut && (
        <span className="snippets__key">
          <Kbd>{shortcut}</Kbd>
        </span>
      )}
      {tagged && (
        <Tag
          size={12}
          className={cx('snippets__tag', forThis && 'snippets__tag--active')}
          fill={forThis ? 'currentColor' : 'none'}
          aria-label={forThis ? 'Tagged for this session' : 'Tagged for other sessions'}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Opened text                                                                 */
/* -------------------------------------------------------------------------- */

interface TextProps {
  snippet: Snippet;
  depth: number;
  onSelect: () => void;
  /** Right-click: `copy` copies what is selected in the text, else all of it. */
  onMenu: (x: number, y: number, copy: MenuItem) => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
}

/** A snippet's whole text, its variables and its note, under its row. To read and copy: nothing here runs it. */
function SnippetText({ snippet: s, depth, onSelect, onMenu, onDragOver, onDrop }: TextProps) {
  const sessions = useSessions((x) => x.sessions);
  const colors = useSettings((x) => x.settings.appearance.highlightSnippets);
  const language = useMemo(() => (colors ? snippetLanguage(s, taggedSessions(s, sessions)) : null), [colors, s, sessions]);
  const box = useRef<HTMLDivElement>(null);
  const variables = variableRows(s.text, s.variables).filter((v) => v.used && (v.value || v.ask));
  return (
    <div
      ref={box}
      id={`snippet-text-${s.id}`}
      role="group"
      aria-label={`Text of ${s.name}`}
      className="snippets__text"
      style={{ marginLeft: 8 + depth * 14 + 18 }}
      onMouseDown={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onSelect();
        const sel = window.getSelection();
        const part = sel && box.current?.contains(sel.anchorNode) && box.current.contains(sel.focusNode) ? sel.toString() : '';
        onMenu(e.clientX, e.clientY, {
          label: part ? 'Copy' : 'Copy text',
          icon: <Copy size={14} />,
          onClick: () => api.app.writeClipboard(part || s.text)
        });
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <pre className="snippets__code" tabIndex={0}>
        <SyntaxText text={s.text} language={language} />
      </pre>
      {variables.length > 0 && (
        <div className="snippets__note snippets__vars">
          {variables.map((v) => (
            <div key={v.name}>
              <span>{v.name}</span> = {isSecretName(v.name) && v.value ? '••••' : v.value}
              {v.ask && <em>{v.value ? ' (asks)' : 'asks'}</em>}
            </div>
          ))}
        </div>
      )}
      {s.note && <div className="snippets__note">{s.note}</div>}
    </div>
  );
}
