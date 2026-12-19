import type { PuttyExportResult } from '@shared/types';

const MAX_NAMES = 3;

/** "a", "a and b", "a, b and c", "a, b, c and 4 more". */
function nameList(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES);
  const more = names.length - shown.length;
  const parts = more ? [...shown, `${more} more`] : shown;
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What a PuTTY export could not write, in words; "" when everything is in the file. */
export function puttyExportNotes({ skipped, withoutKey }: Pick<PuttyExportResult, 'skipped' | 'withoutKey'>): string {
  const notes: string[] = [];
  if (skipped.length) notes.push(`Left out, as PuTTY has no local terminals or S3: ${nameList(skipped)}.`);
  if (withoutKey.length) notes.push(`Without a key, as it is in Credentials and not in a file: ${nameList(withoutKey)}.`);
  return notes.join(' ');
}
