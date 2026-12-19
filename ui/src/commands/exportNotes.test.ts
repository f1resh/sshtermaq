import { describe, expect, it } from 'vitest';
import { puttyExportNotes } from './exportNotes';

describe('what a PuTTY export says', () => {
  it('nothing when everything is in the file', () => {
    expect(puttyExportNotes({ skipped: [], withoutKey: [] })).toBe('');
  });

  it('names the sessions left out and those without their key', () => {
    expect(puttyExportNotes({ skipped: ['cmd'], withoutKey: ['web-01', 'web-02'] })).toBe(
      'Left out, as PuTTY has no local terminals or S3: cmd. Without a key, as it is in Credentials and not in a file: web-01 and web-02.'
    );
  });

  it('shortens a long list', () => {
    expect(puttyExportNotes({ skipped: ['a', 'b', 'c'], withoutKey: [] })).toContain(': a, b and c.');
    expect(puttyExportNotes({ skipped: ['a', 'b', 'c', 'd', 'e'], withoutKey: [] })).toContain(': a, b, c and 2 more.');
  });
});
