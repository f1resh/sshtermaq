/**
 * The values a snippet asks for ({{?Name}}, {{?Name:default}}), one field each (useUi dialog 'snippetValues', opened by
 * askSnippetValues() in runSnippet.ts). Names that look like secrets get a password field and are never offered again.
 */
import { useId, useState } from 'react';
import { SquareChevronRight } from 'lucide-react';
import { Button, Modal, TextInput } from '@/components/ui';
import { FormField } from '@/components/dialogs/common/controls';
import type { DialogState } from '@/store/ui';
import './snippets.css';

export type SnippetValuesState = Extract<DialogState, { type: 'snippetValues' }>;

export function SnippetValuesDialog({ dialog, onSubmit, onCancel }: { dialog: SnippetValuesState; onSubmit: (values: Record<string, string>) => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(dialog.fields.map((f) => [f.name, f.value])));
  const base = useId();
  const submit = () => onSubmit(values);
  return (
    <Modal
      open
      title={dialog.title}
      icon={<SquareChevronRight size={18} />}
      onClose={onCancel}
      width={460}
      footer={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={submit}>
            {dialog.confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="dlg-input-form snippet-values"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {dialog.fields.map((f, i) => (
          <FormField key={f.name} label={f.name} htmlFor={`${base}-${i}`}>
            <TextInput
              id={`${base}-${i}`}
              type={f.secret ? 'password' : 'text'}
              value={values[f.name] ?? ''}
              autoComplete="off"
              spellCheck={false}
              onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))}
              onFocus={(e) => e.currentTarget.select()}
            />
          </FormField>
        ))}
        {/* Enter in a field submits the form. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
