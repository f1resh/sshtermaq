/**
 * A snippet's shortcut in its editor: click and press the keys. A combination that is taken (a command, another
 * snippet, the system) is refused with the reason; the next free one of Alt+Shift+1..9 (⌥⌘1..9) is one click away.
 */
import { useState } from 'react';
import { formatChord, normalizeChord } from '@/commands/chords';
import { commandInfo } from '@/commands/commands';
import { useChordRecorder } from '@/components/dialogs/common/hooks';
import { FormField } from '@/components/dialogs/common/controls';
import { Button, cx } from '@/components/ui';
import { useSettings, useSnippets } from '@/store/data';
import { freeShortcut, shortcutProblem, shortcutWarning, type ShortcutContext } from './shortcuts';

export function ShortcutField({
  value,
  onChange,
  snippetId,
  recording,
  onRecording
}: {
  value: string;
  onChange: (chord: string) => void;
  snippetId: string | undefined;
  /** Waiting for keys; held by the dialog, whose Escape then only ends this. */
  recording: boolean;
  onRecording: (on: boolean) => void;
}) {
  const bindings = useSettings((s) => s.settings.keybindings);
  const snippets = useSnippets((s) => s.snippets);
  const [refused, setRefused] = useState<string | null>(null);
  const ctx: ShortcutContext = { bindings, snippets, exceptId: snippetId, commandLabel: (id) => commandInfo(id)?.label };

  const set = (chord: string) => {
    setRefused(null);
    onChange(chord);
  };
  useChordRecorder(recording, {
    onChord: (chord) => {
      onRecording(false);
      const problem = chord ? shortcutProblem(chord, ctx) : null;
      if (problem) setRefused(problem);
      else set(chord);
    },
    onCancel: () => onRecording(false)
  });

  const chord = normalizeChord(value);
  const free = chord ? '' : freeShortcut(ctx);
  // A stored one can clash later: a key binding changed in Settings.
  const clash = chord ? shortcutProblem(chord, ctx) : null;
  return (
    <FormField
      label="Shortcut"
      error={refused}
      warning={clash ?? shortcutWarning(chord)}
      hint={recording ? 'Press the keys. Esc cancels, Backspace clears.' : 'Runs it in the active terminal.'}
    >
      <div className="snippet-shortcut">
        <button
          type="button"
          className={cx('snippet-shortcut__keys', recording && 'snippet-shortcut__keys--recording')}
          aria-label={`Shortcut: ${recording ? 'press keys' : chord ? formatChord(chord) : 'none'}`}
          data-capture-keys={recording || undefined}
          onClick={() => {
            setRefused(null);
            onRecording(!recording);
          }}
        >
          {recording ? 'Press keys…' : chord ? formatChord(chord) : <span className="muted">None</span>}
        </button>
        {chord ? (
          <Button size="sm" variant="ghost" onClick={() => set('')}>
            Clear
          </Button>
        ) : (
          free && (
            <Button size="sm" onClick={() => set(free)} title="The next free one">
              Use {formatChord(free)}
            </Button>
          )
        )}
      </div>
    </FormField>
  );
}
