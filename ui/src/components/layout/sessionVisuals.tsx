/**
 * Small presentational helpers shared by the tab strip, sidebar, palette, welcome screen and status bar:
 * protocol icons, connection status dots/labels and the "user@host:port" subtitle.
 */
import type { ReactNode } from 'react';
import { Cable, Cloud, Network, Plug, ShieldAlert, SquareTerminal, Terminal, Usb, type LucideIcon } from 'lucide-react';
import { DEFAULT_PORTS, localProgramName } from '@shared/defaults';
import type { Protocol, SessionConfig } from '@shared/types';
import type { PaneStatus } from '@/store/workspace';
import { cx } from '@/components/ui';
import './sessionVisuals.css';

export const PROTOCOL_ICONS: Record<Protocol, LucideIcon> = {
  ssh: Terminal,
  telnet: Network,
  rlogin: Cable,
  raw: Plug,
  serial: Usb,
  local: SquareTerminal,
  s3: Cloud
};

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  ssh: 'SSH',
  telnet: 'Telnet',
  rlogin: 'Rlogin',
  raw: 'Raw',
  serial: 'Serial',
  local: 'Local',
  s3: 'S3'
};

export function ProtocolIcon({ protocol, size = 14, className }: { protocol: Protocol; size?: number; className?: string }) {
  const Icon = PROTOCOL_ICONS[protocol] ?? Terminal;
  return <Icon size={size} className={className} strokeWidth={1.75} aria-hidden />;
}

/** Marks a terminal that runs with administrator rights. */
export function AdminBadge({ text, className }: { text?: boolean; className?: string }) {
  return (
    <span className={cx('admin-badge', text && 'admin-badge--text', className)} title="Runs as administrator" role="img" aria-label="Administrator">
      <ShieldAlert size={12} aria-hidden />
      {text && 'Administrator'}
    </span>
  );
}

/** "user@host:port" (port only when non-default), the serial line + speed, or a local terminal's program + folder. */
export function sessionSubtitle(
  s: Pick<SessionConfig, 'protocol' | 'host' | 'port' | 'username' | 'serial'> & {
    local?: SessionConfig['local'];
    s3?: SessionConfig['s3'];
  }
): string {
  if (s.protocol === 'serial') return `${s.serial.line || 'COM?'} · ${s.serial.baudRate} baud`;
  if (s.protocol === 's3') return s3Subtitle(s.s3);
  if (s.protocol === 'local') {
    const dir = s.local?.startDir.trim();
    return `${localProgramName(s.local?.command ?? '')} · ${dir || '~'}${s.local?.elevated ? ' · administrator' : ''}`;
  }
  const user = s.username ? `${s.username}@` : '';
  const port = s.port && s.port !== DEFAULT_PORTS[s.protocol] ? `:${s.port}` : '';
  const host = s.host.includes(':') && !s.host.startsWith('[') ? `[${s.host}]` : s.host;
  return `${user}${host || '(no host)'}${port}`;
}

/** "s3://bucket/folder · R2" style: where an S3 session goes. */
export function s3Subtitle(o: SessionConfig['s3'] | undefined): string {
  if (!o) return 's3://';
  const where = o.endpoint ? o.endpoint.replace(/^https?:\/\//, '').replace(/\/+$/, '') : 'AWS';
  const path = o.bucket ? `s3://${o.bucket}${o.startPath ? '/' + o.startPath.replace(/^\/+/, '') : ''}` : 'all buckets';
  return `${path} · ${where}`;
}

export const STATUS_LABELS: Record<PaneStatus, string> = {
  idle: 'Not connected',
  connecting: 'Connecting',
  authenticating: 'Authenticating',
  connected: 'Connected',
  disconnected: 'Disconnected',
  error: 'Error'
};

export function StatusDot({ status, className, title }: { status: PaneStatus; className?: string; title?: string }) {
  return <span className={cx('status-dot', `status-dot--${status}`, className)} title={title ?? STATUS_LABELS[status]} aria-label={STATUS_LABELS[status]} />;
}

/** Swatches offered for tab / session colours. */
export const COLOR_SWATCHES: { name: string; value: string }[] = [
  { name: 'Red', value: '#e5534b' },
  { name: 'Orange', value: '#e8913a' },
  { name: 'Yellow', value: '#d4b13d' },
  { name: 'Green', value: '#3fb950' },
  { name: 'Teal', value: '#2bb3a3' },
  { name: 'Blue', value: '#4c8dff' },
  { name: 'Purple', value: '#a371f7' },
  { name: 'Pink', value: '#e0569c' }
];

export function Swatch({ color, size = 12 }: { color?: string; size?: number }) {
  return (
    <span
      className={cx('swatch', !color && 'swatch--none')}
      style={{ width: size, height: size, background: color || undefined }}
      aria-hidden
    />
  );
}

/** Wraps case-insensitive occurrences of any token in <mark>. */
export function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  const toks = tokens.map((t) => t.toLowerCase()).filter(Boolean);
  if (!toks.length || !text) return <>{text}</>;
  const lower = text.toLowerCase();
  const marks = new Array<boolean>(text.length).fill(false);
  for (const t of toks) {
    for (let i = lower.indexOf(t); i >= 0; i = lower.indexOf(t, i + 1)) marks.fill(true, i, i + t.length);
  }
  return <>{renderMarks(text, marks)}</>;
}

/** Renders text with the characters at `positions` highlighted (fuzzy matches). */
export function HighlightPositions({ text, positions }: { text: string; positions: number[] }) {
  if (!positions.length) return <>{text}</>;
  const marks = new Array<boolean>(text.length).fill(false);
  for (const p of positions) if (p >= 0 && p < text.length) marks[p] = true;
  return <>{renderMarks(text, marks)}</>;
}

function renderMarks(text: string, marks: boolean[]) {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    const m = marks[i];
    let j = i;
    while (j < text.length && marks[j] === m) j++;
    const part = text.slice(i, j);
    out.push(m ? <mark key={i} className="hl">{part}</mark> : <span key={i}>{part}</span>);
    i = j;
  }
  return out;
}
