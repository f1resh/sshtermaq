/**
 * Adds a key to Credentials, inline over the dialog that opened it (the session editor, Settings, the key generator):
 * - 'paste': a text area; the key is inspected while typing (type, fingerprint, passphrase protected) and stored
 *   encrypted under a name (prefilled from its comment);
 * - 'file': a key file chosen before; only its path is stored (a link), under a name (its comment, else the file name).
 *   When saved sessions use that file, it offers to let them use the new entry; onAdded gets the sessions if ticked.
 */
import { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '@/bridge/api';
import { Button, Checkbox, Modal, TextArea, TextInput } from '@/components/ui';
import { osTerms } from '@shared/platform';
import type { KeyInfo, SessionConfig, VaultKey } from '@shared/types';
import { useSessions } from '@/store/data';
import { useVaultKeys, withUnlock } from '@/store/vault';
import { Callout, FormField, Spinner } from '../common/controls';
import { errorMessage } from '../common/hooks';
import { KeyCard } from './KeyCard';
import { nameTaken, sessionsUsingFile, someNames, suggestedKeyName } from './vaultModel';

export function AddKeyDialog({
  mode,
  path = '',
  initialText = '',
  editing,
  onClose,
  onAdded
}: {
  mode: 'paste' | 'file';
  /** mode 'file': the chosen key file. */
  path?: string;
  /** mode 'paste': text to start with (the key generator's new key). */
  initialText?: string;
  /** The session editor: the session it edits, which gets the key in any case ('' for Default Settings). */
  editing?: string;
  onClose: () => void;
  /** `sessions`: the other saved sessions with this key file that should use the key too. */
  onAdded: (key: VaultKey, sessions: SessionConfig[]) => void;
}) {
  const keys = useVaultKeys();
  const [text, setText] = useState(initialText);
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [inspectError, setInspectError] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [name, setName] = useState('');
  const nameEdited = useRef(false);
  const [saving, setSaving] = useState(false);
  const [others, setOthers] = useState(false);
  const allSessions = useSessions((s) => s.sessions);
  const users = mode === 'file' ? sessionsUsingFile(path, allSessions, editing) : [];
  const [error, setError] = useState('');

  // Inspect the pasted text (debounced) or the file, and offer a name until the user types one.
  useEffect(() => {
    const source = mode === 'file' ? path : text;
    if (!source.trim()) {
      setInfo(null);
      setInspectError('');
      return;
    }
    let alive = true;
    setInspecting(true);
    const timer = setTimeout(
      () => {
        (mode === 'file' ? api.keys.inspect(path) : api.vault.inspectText(text))
          .then((i) => {
            if (!alive) return;
            setInfo(i);
            setInspectError('');
            if (!nameEdited.current) setName(suggestedKeyName(i, mode === 'file' ? path : ''));
          })
          .catch((e) => {
            if (!alive) return;
            setInfo(null);
            setInspectError(errorMessage(e));
          })
          .finally(() => alive && setInspecting(false));
      },
      mode === 'file' ? 0 : 250
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [mode, path, text]);

  const taken = nameTaken(name, keys);
  const canAdd = !!info && !!name.trim() && !taken && !saving;

  const add = async () => {
    setSaving(true);
    setError('');
    try {
      const k = mode === 'file' ? await api.vault.addKeyFile(name.trim(), path) : await withUnlock(() => api.vault.addKeyText(name.trim(), text));
      if (k) onAdded(k, others ? users : []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      width={600}
      icon={<KeyRound size={18} />}
      title={mode === 'file' ? 'Add a key file to Credentials' : 'Paste a private key'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canAdd} onClick={() => void add()}>
            {saving ? 'Adding…' : 'Add to Credentials'}
          </Button>
        </>
      }
    >
      <div className="vault-add">
        {mode === 'paste' ? (
          <FormField label="Private key" hint="OpenSSH, PEM or PuTTY .ppk: the whole text, including the BEGIN / END lines.">
            <TextArea
              value={text}
              onChange={setText}
              rows={8}
              className="mono-text vault-add__text"
              placeholder={'-----BEGIN OPENSSH PRIVATE KEY-----\n…\n-----END OPENSSH PRIVATE KEY-----'}
              aria-label="Private key text"
              spellCheck={false}
              autoFocus
            />
          </FormField>
        ) : (
          <FormField label="Key file">
            <div className="mono-text vault-add__path">{path}</div>
          </FormField>
        )}

        {inspecting && !info && <Spinner size={14} label="Reading the key…" />}
        {inspectError && <Callout tone="danger" title="Not a usable private key">{inspectError}</Callout>}
        {info && <KeyCard info={info} />}

        <FormField label="Name" hint="How the key is listed in Credentials and in a session's key choice." error={taken ? 'A key with this name already exists' : undefined}>
          <TextInput
            value={name}
            onChange={(v) => {
              nameEdited.current = true;
              setName(v);
            }}
            placeholder={suggestedKeyName(info, mode === 'file' ? path : '')}
            aria-label="Key name"
          />
        </FormField>

        {users.length > 0 && (
          <div className="vault-add__others">
            <Checkbox checked={others} onChange={setOthers} label={othersLabel(users.length, editing !== undefined)} />
            <span className="muted">{someNames(users.map((s) => s.name))}</span>
          </div>
        )}

        <p className="muted vault-add__note">
          {mode === 'file'
            ? 'Only the path is stored: the file stays where it is, and SSHTermaq reads it at each connection.'
            : `The key is stored encrypted with ${osTerms.encryptedWith}, exactly as pasted (a passphrase stays on it).`}
        </p>
        {error && <Callout tone="danger" title="Could not add the key">{error}</Callout>}
      </div>
    </Modal>
  );
}

/** "Also use it in 2 other sessions with this key file" (from the session editor: "other" than the edited one). */
function othersLabel(n: number, inEditor: boolean): string {
  return `Also use it in ${n}${inEditor ? ' other' : ''} session${n === 1 ? '' : 's'} with this key file`;
}
