/**
 * The Variables of the snippet editor: what each {{name}} in the command stands for. A name typed in the command gets its
 * row by itself (variableRows), so the command stays the one place that says which there are; renaming a row renames it
 * there too.
 */
import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button, Checkbox, IconButton, TextInput } from '@/components/ui';
import type { SnippetVariable } from '@shared/types';
import { insertVariable, renameInText, variableNameError, variableRows, type VariableRow } from './snippetModel';

export interface VariablesEditorProps {
  text: string;
  variables: SnippetVariable[];
  onChange: (patch: { text?: string; variables: SnippetVariable[] }) => void;
  /** The command's text and what is selected in it, for "Add variable". */
  selection: () => { text: string; start: number; end: number };
}

export function VariablesEditor({ text, variables, onChange, selection }: VariablesEditorProps) {
  const rows = variableRows(text, variables);
  const names = rows.map((r) => r.name);
  const box = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<string | null>(null);

  // A new one has a made-up name: ready to be typed over.
  useEffect(() => {
    if (!added) return;
    const input = box.current?.querySelector<HTMLInputElement>(`[data-variable="${CSS.escape(added)}"] input`);
    input?.focus();
    input?.select();
    setAdded(null);
  }, [added]);

  const update = (name: string, patch: Partial<SnippetVariable>) => {
    const { used: _, ...row } = rows.find((r) => r.name === name)!;
    const next = { ...row, ...patch };
    onChange({ variables: variables.some((v) => v.name === name) ? variables.map((v) => (v.name === name ? next : v)) : [...variables, next] });
  };
  const rename = (from: string, to: string) =>
    onChange({ text: renameInText(text, from, to), variables: variables.map((v) => (v.name === from ? { ...v, name: to } : v)) });
  const add = () => {
    const at = selection();
    const r = insertVariable(at.text, at.start, at.end, names);
    onChange({ text: r.text, variables: [...variables, r.variable] });
    setAdded(r.variable.name);
  };

  return (
    <div className="field dlg-field snippet-vars" role="group" aria-label="Variables" style={{ gridColumn: '1 / -1' }} ref={box}>
      <div className="snippet-vars__head">
        <span className="field__label">Variables</span>
        {/* Keeps the selection in the command visible. */}
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onMouseDown={(e) => e.preventDefault()} onClick={add}>
          Add variable
        </Button>
      </div>
      {/* By position: a row keeps its fields (and the focus) while its name changes. */}
      {rows.map((r, i) => (
        <Row
          key={i}
          row={r}
          others={names.filter((n) => n !== r.name)}
          onRename={(to) => rename(r.name, to)}
          onUpdate={(patch) => update(r.name, patch)}
          onRemove={() => onChange({ variables: variables.filter((v) => v.name !== r.name) })}
        />
      ))}
      <div className="snippet-editor__help">
        {rows.length ? (
          'The values are filled in before the text is typed, so they work in every shell.'
        ) : (
          <>
            For a value you change now and then: write <code>{'{{name}}'}</code> in the command, or select the value there and press Add variable.
          </>
        )}
      </div>
    </div>
  );
}

interface RowProps {
  row: VariableRow;
  others: string[];
  onRename: (to: string) => void;
  onUpdate: (patch: Partial<SnippetVariable>) => void;
  onRemove: () => void;
}

function Row({ row, others, onRename, onUpdate, onRemove }: RowProps) {
  // The name as it is being typed; null: not being changed. It counts when the field is left.
  const [typed, setTyped] = useState<string | null>(null);
  const error = typed === null ? null : variableNameError(typed.trim(), others);
  const commit = () => {
    if (typed !== null && !error && typed.trim() !== row.name) onRename(typed.trim());
    if (!error) setTyped(null);
    return !error;
  };
  const note = !row.used ? 'Not used in the command' : !row.value && !row.ask ? `No value: {{${row.name}}} is typed as written` : null;
  return (
    <div className="snippet-vars__row" data-variable={row.name}>
      <TextInput
        aria-label="Variable name"
        className="snippet-vars__name"
        value={typed ?? row.name}
        invalid={!!error}
        spellCheck={false}
        autoComplete="off"
        onChange={setTyped}
        onBlur={() => {
          if (!commit()) setTyped(null);   // not a possible name: the old one stays
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
          e.preventDefault();   // would save the snippet
          if (commit()) e.currentTarget.closest('.snippet-vars__row')?.querySelector<HTMLInputElement>('.snippet-vars__value')?.focus();
        }}
      />
      <TextInput
        aria-label={`Value of ${row.name}`}
        className="snippet-vars__value"
        value={row.value}
        placeholder="value"
        spellCheck={false}
        autoComplete="off"
        onChange={(value) => onUpdate({ value })}
      />
      <Checkbox label="Ask each time" title="Asks when the snippet runs, with this value filled in" checked={row.ask} onChange={(ask) => onUpdate({ ask })} />
      {row.used ? (
        <span />
      ) : (
        <IconButton size="sm" label={`Remove ${row.name}`} onClick={onRemove}>
          <X size={14} />
        </IconButton>
      )}
      {(error || note) && <div className={error ? 'snippet-vars__note snippet-vars__note--error' : 'snippet-vars__note'}>{error ?? note}</div>}
    </div>
  );
}
