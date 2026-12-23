/**
 * Snippet editor (useUi dialog 'snippetEditor'): name, folder, the text with its placeholders and variables, Enter after the last
 * line, its syntax colours and shortcut, "Ask before running", the pause between lines, session tags and a note.
 * Snippets are plain text on disk: the editor says so and warns when the text looks like it holds a password.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { FolderTree, SquareChevronRight, X } from 'lucide-react';
import { Button, Modal, NumberInput, Select, Switch, TextArea, TextInput } from '@/components/ui';
import { Callout, ComboInput, FieldGrid, FormField, Section, ToggleRow, type ComboOption } from '@/components/dialogs/common/controls';
import { useSessions, useSettings, useSnippets } from '@/store/data';
import type { DialogState } from '@/store/ui';
import { createSnippet, normalizeFolder, sessionLabel, SNIPPET_PAUSE_MAX_MS, SNIPPET_PAUSE_MIN_MS } from '@shared/defaults';
import type { Snippet, SnippetSyntax } from '@shared/types';
import { saveSnippet } from './runSnippet';
import { ShortcutField } from './ShortcutField';
import { looksLikeSecret, snippetParams } from './snippetModel';
import { SYNTAX_NAMES, detectSyntax, snippetLanguage, taggedSessions } from './syntax';
import { CodeArea } from './SyntaxText';
import { VariablesEditor } from './VariablesEditor';
import './snippets.css';

export type SnippetEditorState = Extract<DialogState, { type: 'snippetEditor' }>;

export function SnippetEditor({ dialog, onClose }: { dialog: SnippetEditorState; onClose: () => void }) {
  const existing = useSnippets((s) => s.byId(dialog.snippetId));
  const snippetFolders = useSnippets((s) => s.folders);
  const sessions = useSessions((s) => s.sessions);
  const sessionFolders = useSessions((s) => s.folders);
  const [draft, setDraft] = useState<Snippet>(() => createSnippet({ ...(existing ?? {}), ...(existing ? {} : dialog.draft) }));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const colors = useSettings((s) => s.settings.appearance.highlightSnippets);
  const ids = { name: useId(), folder: useId(), text: useId(), syntax: useId(), note: useId(), pause: useId() };
  const set = (patch: Partial<Snippet>) => setDraft((d) => ({ ...d, ...patch }));

  const textError = !draft.text.trim() ? 'Write the command to send' : null;
  const secret = looksLikeSecret(draft.text, draft.variables);
  const asked = useMemo(() => snippetParams(draft.text), [draft.text]);
  const folderOptions: ComboOption[] = snippetFolders.map((f) => ({ value: f }));
  const folderNorm = normalizeFolder(draft.folder);
  const newFolder = !!folderNorm && !snippetFolders.includes(folderNorm);

  /* ---- variables ---- */
  const textSeen = useRef(false);   // the command had the focus: its cursor is where the user left it
  const selection = () => {
    const el = document.getElementById(ids.text) as HTMLTextAreaElement;
    // Its own text: a stored \r\n is one character there.
    const end = el.value.length;
    return textSeen.current ? { text: el.value, start: el.selectionStart, end: el.selectionEnd } : { text: el.value, start: end, end };
  };

  /* ---- syntax ---- */
  const tagged = useMemo(() => taggedSessions(draft, sessions), [draft.sessionIds, draft.sessionFolders, sessions]);   // eslint-disable-line react-hooks/exhaustive-deps
  const language = colors ? snippetLanguage(draft, tagged) : null;
  const syntaxOptions: { value: SnippetSyntax; label: string }[] = [
    { value: 'auto', label: `Auto (${SYNTAX_NAMES[detectSyntax(draft.text, tagged)]})` },
    { value: 'sh', label: SYNTAX_NAMES.sh },
    { value: 'powershell', label: SYNTAX_NAMES.powershell },
    { value: 'cmd', label: SYNTAX_NAMES.cmd },
    { value: 'none', label: 'None' }
  ];

  /* ---- session tags ---- */
  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const tagOptions = useMemo(() => {
    const opts: { value: string; label: string; disabled?: boolean }[] = [{ value: '', label: 'Add a session or a folder of sessions…' }];
    for (const f of sessionFolders)
      if (!draft.sessionFolders.includes(f)) opts.push({ value: `f:${f}`, label: `Folder: ${f.split('/').join(' / ')}` });
    const sorted = [...sessions].sort((a, b) => sessionLabel(a).localeCompare(sessionLabel(b)));
    for (const s of sorted)
      if (!draft.sessionIds.includes(s.id) && s.protocol !== 's3')
        opts.push({ value: `s:${s.id}`, label: s.folder ? `${sessionLabel(s)}  (${s.folder})` : sessionLabel(s) });
    return opts;
  }, [sessions, sessionFolders, draft.sessionFolders, draft.sessionIds]);
  const addTag = (v: string) => {
    if (v.startsWith('f:')) set({ sessionFolders: [...draft.sessionFolders, v.slice(2)] });
    else if (v.startsWith('s:')) set({ sessionIds: [...draft.sessionIds, v.slice(2)] });
  };

  const save = async () => {
    setTouched(true);
    if (textError || saving) return;
    setSaving(true);
    const stored = await saveSnippet({ ...draft, name: draft.name.trim(), folder: folderNorm, variables: draft.variables.filter((v) => v.value || v.ask) });
    setSaving(false);
    if (stored) onClose();
  };

  return (
    <Modal
      open
      title={existing ? 'Edit snippet' : 'New snippet'}
      icon={<SquareChevronRight size={18} />}
      onClose={onClose}
      onEscape={() => (recording ? setRecording(false) : onClose())}
      width={640}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} disabled={saving || (touched && !!textError)}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="snippet-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Section>
          <FieldGrid cols={2}>
            <FormField label="Name" hint="Empty: named after the first line" htmlFor={ids.name}>
              <TextInput id={ids.name} value={draft.name} onChange={(v) => set({ name: v })} placeholder="Restart nginx" autoFocus />
            </FormField>
            <FormField label="Folder" hint={newFolder ? `Folder "${folderNorm}" will be created` : 'Use "/" for nested folders'} htmlFor={ids.folder}>
              <ComboInput id={ids.folder} value={draft.folder} options={folderOptions} placeholder="(top level)" onChange={(v) => set({ folder: v })} />
            </FormField>
            <FormField
              label="Command"
              span="all"
              htmlFor={ids.text}
              error={touched ? textError : null}
              hint={
                <span className="snippet-editor__help">
                  Each line is typed and followed by Enter. Filled in when it runs: <code>{'{{host}}'}</code> <code>{'{{user}}'}</code>{' '}
                  <code>{'{{port}}'}</code> <code>{'{{session}}'}</code>; <code>{'{{?Name}}'}</code> or <code>{'{{?Name:default}}'}</code> asks for a
                  value first{asked.length ? ` (this one asks for: ${asked.map((p) => p.name).join(', ')})` : ''}.
                </span>
              }
            >
              <CodeArea
                id={ids.text}
                language={language}
                className="snippet-editor__text"
                value={draft.text}
                onChange={(v) => set({ text: v })}
                onFocus={() => (textSeen.current = true)}
                rows={6}
                placeholder={'sudo systemctl restart nginx\nsystemctl status nginx --no-pager'}
                onKeyDown={(e) => {
                  // Ctrl+Enter saves (Enter is a new line here).
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void save();
                  }
                }}
              />
            </FormField>
            <VariablesEditor text={draft.text} variables={draft.variables} onChange={set} selection={selection} />
            <FormField
              label="Syntax"
              htmlFor={ids.syntax}
              hint={colors ? 'Only the colors here, never what is sent.' : 'Colors are off in Settings › Appearance.'}
            >
              <Select id={ids.syntax} value={draft.syntax} options={syntaxOptions} onChange={(syntax) => set({ syntax })} />
            </FormField>
            <ShortcutField
              value={draft.shortcut}
              onChange={(shortcut) => set({ shortcut })}
              snippetId={existing?.id}
              recording={recording}
              onRecording={setRecording}
            />
          </FieldGrid>
          {secret && (
            <Callout tone="warning" title="This looks like a password">
              Snippets are saved as plain text. Use <code>{'{{?Password}}'}</code>, or a variable with “Ask each time” and no value, to be asked for it when the snippet runs.
            </Callout>
          )}
        </Section>

        <Section title="Running">
          <ToggleRow
            label="Press Enter after the last line"
            description="Off: the text is typed and waits for you to press Enter (Shift+click does this once)."
            checked={draft.enter}
            onChange={(v) => set({ enter: v })}
          />
          <ToggleRow
            label="Ask before running"
            description="Shows the text, filled in, with Run and Cancel. For commands that delete or restart things."
            checked={draft.confirm}
            onChange={(v) => set({ confirm: v })}
          />
          <div className="dlg-row">
            <div className="dlg-row__text">
              <div className="dlg-row__label">Pause between lines</div>
              <div className="dlg-row__desc">
                Lines are sent one after another without waiting for a command to finish. A pause gives each one time to
                start; for commands that ask questions use <code>&amp;&amp;</code> or a script.
              </div>
            </div>
            <div className="dlg-row__control snippet-editor__pause">
              <NumberInput
                id={ids.pause}
                aria-label="Pause in milliseconds"
                value={draft.pauseMs}
                min={SNIPPET_PAUSE_MIN_MS}
                max={SNIPPET_PAUSE_MAX_MS}
                step={100}
                disabled={!draft.pauseEnabled}
                onChange={(v) => set({ pauseMs: v })}
              />
              <span className="snippet-editor__help">ms</span>
              <Switch checked={draft.pauseEnabled} onChange={(v) => set({ pauseEnabled: v })} title="Pause between lines" />
            </div>
          </div>
        </Section>

        <Section
          title="Sessions"
          description="Tag the sessions this snippet is for: the Snippets list can show only the ones tagged for the active tab's session. A folder includes its subfolders."
        >
          <div className="snippet-editor__tags">
            {draft.sessionFolders.map((f) => (
              <span key={`f:${f}`} className="snippet-editor__chip" title={`Sessions in ${f} and its subfolders`}>
                <FolderTree size={13} />
                <span>{f.split('/').join(' / ')}</span>
                <button type="button" aria-label={`Remove ${f}`} onClick={() => set({ sessionFolders: draft.sessionFolders.filter((x) => x !== f) })}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {draft.sessionIds.map((id) => {
              const s = byId.get(id);
              return (
                <span key={`s:${id}`} className={s ? 'snippet-editor__chip' : 'snippet-editor__chip snippet-editor__chip--gone'} title={s ? sessionLabel(s) : 'A deleted session'}>
                  <span>{s ? sessionLabel(s) : 'Deleted session'}</span>
                  <button type="button" aria-label={`Remove ${s ? sessionLabel(s) : 'the deleted session'}`} onClick={() => set({ sessionIds: draft.sessionIds.filter((x) => x !== id) })}>
                    <X size={12} />
                  </button>
                </span>
              );
            })}
            {!draft.sessionFolders.length && !draft.sessionIds.length && <span className="snippet-editor__none">Not tagged: for any session</span>}
          </div>
          {tagOptions.length > 1 && <Select aria-label="Add a session tag" value="" options={tagOptions} onChange={addTag} />}
        </Section>

        <Section title="Note">
          <FormField htmlFor={ids.note} hint="Saved as plain text in snippets.json in the data folder, like the command.">
            <TextArea id={ids.note} value={draft.note} onChange={(v) => set({ note: v })} rows={2} placeholder="What it is for, when to use it" />
          </FormField>
        </Section>
      </form>
    </Modal>
  );
}
