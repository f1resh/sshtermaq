/**
 * Under the key generator's save buttons: where the private key was saved, and "Add to Credentials…", which links that
 * file (only its path is kept there). A file that is linked already says under which name.
 */
import { useEffect, useRef, useState } from 'react';
import { KeySquare } from 'lucide-react';
import { Button, toast } from '@/components/ui';
import { useVaultKeys } from '@/store/vault';
import { Callout } from '../common/controls';
import { AddKeyDialog } from '../credentials/AddKeyDialog';
import { linkedKey } from '../credentials/vaultModel';

export function SavedKeyOffer({ path }: { path: string }) {
  const keys = useVaultKeys();
  const [adding, setAdding] = useState(false);
  const linked = linkedKey(path, keys);
  const box = useRef<HTMLDivElement>(null);
  // It appears under the save buttons, often below what the dialog shows.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });  // braces: newer engines return a promise, which is no cleanup
  }, []);
  return (
    <div ref={box}>
      <Callout
        tone="success"
        title="Private key saved"
        className="keygen-saved"
        actions={
          linked ? undefined : (
            <Button size="sm" icon={<KeySquare size={14} />} onClick={() => setAdding(true)}>
              Add to Credentials…
            </Button>
          )
        }
      >
        <div className="mono-text keygen-saved__path">{path}</div>
        {linked ? `In Credentials as “${linked.name}”, linked to this file.` : 'Add it to Credentials to use it in sessions by its name. It is only linked: the file stays where it is.'}
      </Callout>
      {adding && (
        <AddKeyDialog
          mode="file"
          path={path}
          onClose={() => setAdding(false)}
          onAdded={(k) => {
            setAdding(false);
            toast.success('Added to Credentials', k.name);
          }}
        />
      )}
    </div>
  );
}
