/**
 * Syntax colours of a snippet's text (pure; unit-tested): which shell language it is in, and its pieces. Small on
 * purpose: one-liners and short scripts, not a parser. A wrong guess only changes colours, never what is sent.
 * The pieces joined are always exactly the text: the editor lays them over its text field.
 */
import { localProgramName } from '@shared/defaults';
import { isMac } from '@shared/platform';
import type { SessionConfig, Snippet, SnippetSyntax } from '@shared/types';

export type SyntaxLanguage = Exclude<SnippetSyntax, 'auto' | 'none'>;

export type TokenKind = 'text' | 'comment' | 'string' | 'variable' | 'keyword' | 'command' | 'option' | 'number' | 'operator' | 'placeholder';

export interface Token {
  kind: TokenKind;
  text: string;
}

export const SYNTAX_NAMES: Record<SyntaxLanguage, string> = { sh: 'Bash / sh', powershell: 'PowerShell', cmd: 'Command Prompt' };

type TerminalOf = Pick<SessionConfig, 'protocol' | 'local'>;

/* -------------------------------------------------------------------------- */
/* Which language                                                              */
/* -------------------------------------------------------------------------- */

const PS_VERBS =
  'Add|Clear|Close|Compare|Complete|Connect|Convert|ConvertFrom|ConvertTo|Copy|Debug|Disable|Disconnect|Dismount|Enable|Enter|Exit|Expand|Export|Find|ForEach|Format|Get|Grant|Group|Import|Initialize|Install|Invoke|Join|Limit|Measure|Mount|Move|New|Open|Out|Pop|Push|Read|Receive|Register|Remove|Rename|Repair|Reset|Resize|Resolve|Restart|Restore|Resume|Revoke|Save|Search|Select|Send|Set|Show|Sort|Split|Start|Stop|Submit|Suspend|Switch|Sync|Tee|Test|Trace|Unblock|Uninstall|Unlock|Unregister|Update|Wait|Where|Write';

const POWERSHELL_SIGNS = [
  /^#!.*\bpwsh\b/,
  /\$env:\w/i,
  /\$_[.\s)}]/,
  // Get-ChildItem, Restart-Service: written with capitals, as add-apt-repository or tmux's set-option are not.
  new RegExp(`(^|[\\s|;({=&])(${PS_VERBS})-[A-Z][A-Za-z]+\\b`),
  /(^|[\s|;({=])(get-(childitem|content|process|service|item|command|help|date|location|eventlog|winevent|netipaddress)|set-(location|content|executionpolicy)|invoke-(webrequest|restmethod|expression|command)|write-(host|output)|select-(object|string)|where-object|foreach-object|restart-(service|computer)|new-item|remove-item|copy-item|test-(path|netconnection))\b/i,
  /^[^\S\n]*\$\w+[^\S\n]*=[^=]/m,
  /\[[A-Z][\w.]*\]::/
];

const CMD_SIGNS = [
  /%[A-Za-z_]\w{2,}%/,
  /^[^\S\n]*@?echo[^\S\n]+(on|off)[^\S\n]*$/im,
  /^[^\S\n]*@(echo|rem|setlocal|call)\b/im,
  /^[^\S\n]*(rem(\s|$)|::)/im,
  /\bfor\s+(\/[a-z]\s+)?("[^"\n]*"\s+)?%%?~?[a-z]\s+in\s*\(/i,
  /\bif\s+(\/i\s+)?(not\s+)?(exist|errorlevel)\s/i,
  /^[^\S\n]*set\s+\/[pa]\s/im,
  /^[^\S\n]*(setlocal|endlocal)\b/im,
  /^[^\S\n]*(dir|copy|del|erase|type|rd|rmdir|move)\b[^\n]*\s\/[a-z?](\s|:|$)/im,
  /^[^\S\n]*(xcopy|robocopy|taskkill|tasklist|ipconfig|findstr|attrib|icacls|schtasks|shutdown|net|netsh|sc|reg)(\.exe)?\b[^\n]*\s\/[a-z?]/im
];

/** The language of a text by its own signs; null when it doesn't tell (most one-liners are the same everywhere). */
export function syntaxOfText(text: string): SyntaxLanguage | null {
  if (/^#!/.test(text) && !POWERSHELL_SIGNS[0].test(text)) return 'sh';
  if (POWERSHELL_SIGNS.some((re) => re.test(text))) return 'powershell';
  if (CMD_SIGNS.some((re) => re.test(text))) return 'cmd';
  return null;
}

/** The language a session's terminal most likely speaks: a local terminal's shell; a server's is taken for sh. */
export function syntaxOfSession(s: TerminalOf, mac: boolean = isMac): SyntaxLanguage {
  if (s.protocol !== 'local') return 'sh';
  if (!s.local.command.trim()) return mac ? 'sh' : 'powershell';   // the system's default shell
  const program = localProgramName(s.local.command).toLowerCase();
  if (program === 'pwsh' || program === 'powershell') return 'powershell';
  return program === 'cmd' ? 'cmd' : 'sh';
}

/** The sessions a snippet is tagged for (by id, or through a folder). */
export function taggedSessions(s: Pick<Snippet, 'sessionIds' | 'sessionFolders'>, sessions: SessionConfig[]): SessionConfig[] {
  const inFolder = (folder: string) => s.sessionFolders.some((f) => folder === f || folder.startsWith(f + '/'));
  return sessions.filter((x) => s.sessionIds.includes(x.id) || inFolder(x.folder));
}

/** "Auto": the text's own signs, else the sessions when they all agree, else sh. */
export function detectSyntax(text: string, sessions: TerminalOf[] = []): SyntaxLanguage {
  const own = syntaxOfText(text);
  if (own) return own;
  const languages = new Set(sessions.map((s) => syntaxOfSession(s)));
  return languages.size === 1 ? [...languages][0] : 'sh';
}

/** The language to colour a snippet in; null for none. */
export function snippetLanguage(s: Pick<Snippet, 'syntax' | 'text'>, sessions: TerminalOf[] = []): SyntaxLanguage | null {
  if (s.syntax === 'none') return null;
  return s.syntax === 'auto' ? detectSyntax(s.text, sessions) : s.syntax;
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                      */
/* -------------------------------------------------------------------------- */

/** {{host}}, {{?Name:default}}: as snippetModel.ts reads them. */
const PLACEHOLDER = /\{\{[^{}]*\}\}/y;

class Scanner {
  readonly tokens: Token[] = [];
  pos = 0;
  constructor(readonly text: string) {}

  get done(): boolean {
    return this.pos >= this.text.length;
  }
  /** The match of a sticky expression here, or null. */
  peek(re: RegExp): string | null {
    re.lastIndex = this.pos;
    return re.exec(this.text)?.[0] || null;
  }
  push(kind: TokenKind, text: string): void {
    if (!text) return;
    this.pos += text.length;
    const last = this.tokens[this.tokens.length - 1];
    if (last?.kind === kind && (kind === 'text' || kind === 'string')) last.text += text;
    else this.tokens.push({ kind, text });
  }
  /** Takes the match as `kind`; false when there is none. */
  take(re: RegExp, kind: TokenKind): boolean {
    const m = this.peek(re);
    if (m) this.push(kind, m);
    return !!m;
  }
  /** At the start of a word: the text's start, or after a space or a separator. */
  get wordStart(): boolean {
    return this.pos === 0 || /[\s;|&(){}]/.test(this.text[this.pos - 1]);
  }
}

/** A quoted string from its opening quote to `close` (or the end of the text), with the pieces inside it. */
function scanString(s: Scanner, open: string, close: string, opts: { escape?: RegExp; inside?: RegExp; oneLine?: boolean } = {}): void {
  s.push('string', open);
  while (!s.done) {
    if (s.take(PLACEHOLDER, 'placeholder')) continue;
    if (opts.escape && s.take(opts.escape, 'string')) continue;
    if (opts.inside && s.take(opts.inside, 'variable')) continue;
    if (s.text.startsWith(close, s.pos)) {
      s.push('string', close);
      return;
    }
    if (opts.oneLine && s.text[s.pos] === '\n') return;
    s.push('string', s.text[s.pos]);
  }
}

const NUMBER = /^\d+(\.\d+)?[a-zA-Z%]{0,2}$/;

/* ---- sh ---- */

const SH_VARIABLE = /\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|[0-9@*#?$!-])/y;
const SH_WORD = /(?:(?!\{\{)[^\s'"$`;|&()<>\\])+/y;
/** Words after which a command still follows. */
const SH_BEFORE_COMMAND = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', 'time', '{']);
const SH_KEYWORDS = new Set([
  ...SH_BEFORE_COMMAND, 'fi', 'done', 'for', 'select', 'case', 'esac', 'function', 'return', 'break', 'continue', 'local', 'export', 'readonly', 'declare', 'unset', '}'
]);
const SH_WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'exec', 'command', 'xargs', 'nice', 'ionice', 'watch', 'stdbuf']);

function scanSh(s: Scanner): void {
  let command = true;   // the next word is a command
  let afterFor = false;   // "for x" / "case x": "in" is a keyword
  while (!s.done) {
    const ch = s.text[s.pos];
    if (s.take(PLACEHOLDER, 'placeholder')) {
      command = false;
    } else if (ch === '\n') {
      s.push('text', ch);
      command = true;
      afterFor = false;
    } else if (s.take(/[^\S\n]+/y, 'text') || s.take(/\\[\s\S]?/y, 'text')) {
      continue;
    } else if (ch === '#' && s.wordStart) {
      s.take(/[^\n]+/y, 'comment');
    } else if (s.peek(/\$?'/y)) {
      if (ch === '$') scanString(s, "$'", "'", { escape: /\\[\s\S]/y });
      else scanString(s, "'", "'");
      command = false;
    } else if (ch === '"') {
      scanString(s, '"', '"', { escape: /\\[\s\S]/y, inside: SH_VARIABLE });
      command = false;
    } else if (s.take(/\$\(\(?|`/y, 'operator')) {
      command = true;
    } else if (s.take(SH_VARIABLE, 'variable')) {
      command = false;
    } else if (s.wordStart && s.take(/\d(?:>&\d|>&-|>>?|<)/y, 'operator')) {
      continue;
    } else if (s.take(/&>>?|>&\d?|>>|>\||>|<<<|<<-?|<&?/y, 'operator')) {
      continue;   // a file's name follows, then the command goes on
    } else if (s.take(/&&|\|\|?|;;|[;&()]/y, 'operator')) {
      command = true;
    } else if (command && s.peek(/[A-Za-z_]\w*\+?=/y)) {
      s.take(/[A-Za-z_]\w*/y, 'variable');
      s.take(/\+?=/y, 'operator');
      s.take(SH_WORD, 'text');   // NAME=value command: the command may still follow
    } else {
      const word = s.peek(SH_WORD) ?? ch;
      if (afterFor && word === 'in') {
        s.push('keyword', word);
        afterFor = false;
      } else if (command && SH_KEYWORDS.has(word)) {
        s.push('keyword', word);
        command = SH_BEFORE_COMMAND.has(word);
        afterFor = word === 'for' || word === 'case' || word === 'select';
      } else if (word.startsWith('-') && word.length > 1) {
        s.push('option', word);   // of "sudo -n" too: the command still follows
      } else if (command) {
        s.push('command', word);
        command = SH_WRAPPERS.has(word);
      } else s.push(NUMBER.test(word) ? 'number' : 'text', word);
    }
  }
}

/* ---- PowerShell ---- */

const PS_VARIABLE = /\$(?:\{[^}\n]*\}|(?:[A-Za-z]+:)?\w+|[?^$])/y;
const PS_WORD = /(?:(?!\{\{)[^\s'"$`;|&(){}[\],<>=])+/y;
const PS_KEYWORDS = new Set(
  'if elseif else foreach for while do until switch function filter param return try catch finally throw trap begin process end break continue exit class enum using'.split(' ')
);
const PS_OPERATORS =
  /^-(?:[ic]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)|and|or|xor|not|is|isnot|as|join|f|band|bor)$/i;

function scanPowerShell(s: Scanner): void {
  let command = true;
  let afterForeach = false;
  while (!s.done) {
    const ch = s.text[s.pos];
    if (s.take(PLACEHOLDER, 'placeholder')) {
      command = false;
    } else if (ch === '\n') {
      s.push('text', ch);
      command = true;
    } else if (s.take(/[^\S\n]+/y, 'text') || s.take(/`[\s\S]?/y, 'text')) {
      continue;
    } else if (ch === '<' && s.text[s.pos + 1] === '#') {
      const end = s.text.indexOf('#>', s.pos + 2);
      s.push('comment', s.text.slice(s.pos, end < 0 ? undefined : end + 2));
    } else if (ch === '#' && s.wordStart) {
      s.take(/[^\n]+/y, 'comment');
    } else if (s.peek(/@"[^\S\n]*\n/y)) {
      scanString(s, '@"', '\n"@', { escape: /`[\s\S]/y, inside: PS_VARIABLE });
      command = false;
    } else if (s.peek(/@'[^\S\n]*\n/y)) {
      scanString(s, "@'", "\n'@");
      command = false;
    } else if (ch === '"') {
      scanString(s, '"', '"', { escape: /`[\s\S]|""/y, inside: PS_VARIABLE });
      command = false;
    } else if (ch === "'") {
      scanString(s, "'", "'", { escape: /''/y });
      command = false;
    } else if (s.take(PS_VARIABLE, 'variable')) {
      command = false;
    } else if (s.take(/&&|\|\|?|[;&({}]|\$\(|@[({]|[+\-*/%]?=/y, 'operator')) {
      command = true;
    } else if (s.take(/\d?>>?(?:&1)?|[)[\],<]/y, 'operator')) {
      command = false;
    } else {
      const word = s.peek(PS_WORD) ?? ch;
      const lower = word.toLowerCase();
      if ((command && PS_KEYWORDS.has(lower)) || (afterForeach && lower === 'in')) {
        s.push('keyword', word);
        afterForeach = lower === 'foreach';
      } else if (/^-[A-Za-z]/.test(word)) {
        s.push(PS_OPERATORS.test(word) ? 'operator' : 'option', word);
        command = false;
      } else {
        s.push(NUMBER.test(word) ? 'number' : command || /^[A-Za-z]+-[A-Z][A-Za-z]+$/.test(word) ? 'command' : 'text', word);
        command = false;
      }
    }
  }
}

/* ---- Command Prompt ---- */

const CMD_VARIABLE = /%(?:[A-Za-z_][^%\s]*%|%?~?[a-zA-Z0-9]+|\*)|![A-Za-z_]\w*!/y;
const CMD_WORD = /(?:(?!\{\{)[^\s"%&|<>()=^,!])+/y;
const CMD_KEYWORDS = new Set('if else for do call goto set setlocal endlocal exit pause shift'.split(' '));
const CMD_BEFORE_COMMAND = new Set(['else', 'do', 'call']);

function scanCmd(s: Scanner): void {
  let command = true;
  let afterIf = false;   // its own words: not, exist, ...
  let afterFor = false;
  while (!s.done) {
    const ch = s.text[s.pos];
    if (s.take(PLACEHOLDER, 'placeholder')) {
      command = false;
    } else if (ch === '\n') {
      s.push('text', ch);
      command = true;
      afterIf = afterFor = false;
    } else if (s.take(/[^\S\n]+/y, 'text') || s.take(/\^[\s\S]?/y, 'text')) {
      continue;
    } else if (command && s.take(/(?:rem(?=\s|$)|::)[^\n]*/iy, 'comment')) {
      continue;
    } else if (ch === '"') {
      scanString(s, '"', '"', { inside: CMD_VARIABLE, oneLine: true });
      command = false;
    } else if (s.take(CMD_VARIABLE, 'variable')) {
      command = false;
    } else if (s.take(/&&?|\|\|?|[()@]/y, 'operator')) {
      command = true;
    } else if (s.take(/\d?>>?(?:&\d)?|<|==?|,/y, 'operator')) {
      continue;
    } else {
      const word = s.peek(CMD_WORD) ?? ch;
      const lower = word.toLowerCase();
      if (command && /^:\w/.test(word)) {
        s.push('keyword', word);   // a label
      } else if ((afterIf && /^(not|exist|errorlevel|defined)$/.test(lower)) || (afterFor && /^(in|do)$/.test(lower)) || (command && CMD_KEYWORDS.has(lower))) {
        s.push('keyword', word);
        afterIf ||= lower === 'if';
        afterFor = lower === 'for' || (afterFor && lower !== 'do');
        command = CMD_BEFORE_COMMAND.has(lower);
      } else if (s.wordStart && /^[/-][A-Za-z?]/.test(word)) {
        s.push('option', word);
      } else if (command) {
        s.push('command', word);
        command = false;
      } else s.push(NUMBER.test(word) ? 'number' : 'text', word);
    }
  }
}

/** The pieces of a text in a language; joined they are the text. */
export function highlightSyntax(text: string, language: SyntaxLanguage): Token[] {
  const s = new Scanner(text);
  if (language === 'powershell') scanPowerShell(s);
  else if (language === 'cmd') scanCmd(s);
  else scanSh(s);
  return s.tokens;
}
