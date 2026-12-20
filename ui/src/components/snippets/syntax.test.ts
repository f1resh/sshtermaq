import { describe, expect, it } from 'vitest';
import { createDefaultSession } from '@shared/defaults';
import type { SessionConfig } from '@shared/types';
import { detectSyntax, highlightSyntax, snippetLanguage, syntaxOfSession, syntaxOfText, taggedSessions, type SyntaxLanguage, type TokenKind } from './syntax';

const LANGUAGES = ['sh', 'powershell', 'cmd'] as const;

/** The pieces of one kind, in order. */
const of = (text: string, lang: SyntaxLanguage, kind: TokenKind) =>
  highlightSyntax(text, lang)
    .filter((t) => t.kind === kind)
    .map((t) => t.text);

const local = (command: string): SessionConfig => {
  const s = createDefaultSession({ protocol: 'local' });
  return { ...s, local: { ...s.local, command } };
};

describe('which language', () => {
  it('PowerShell by its cmdlets, variables and .NET calls', () => {
    for (const t of [
      'Get-ChildItem -Recurse', 'ls | Where-Object { $_.Length -gt 1mb }', 'echo $env:PATH', '$x = 5', '[Math]::Round(1.5)', 'get-childitem C:\\', '#!/usr/bin/env pwsh\nls'
    ])
      expect(syntaxOfText(t), t).toBe('powershell');
  });

  it('Command Prompt by %VAR%, its options and batch commands', () => {
    for (const t of [
      'echo %PATH%', '@echo off\ndir', 'rem a note\ncopy a b', 'for %%f in (*.txt) do type %%f', 'if exist a.txt del a.txt', 'del /q *.tmp', 'ipconfig /all',
      'taskkill /im notepad.exe /f', 'set /p NAME=Name?'
    ])
      expect(syntaxOfText(t), t).toBe('cmd');
  });

  it('does not take Linux commands for either', () => {
    for (const t of [
      'df -h', 'date +%Y%m%d', 'date "+%Y-%m-%d_%H%M%S"', "printf '%s%%\\n' 5", 'sudo add-apt-repository ppa:x/y', 'tmux set-option -g mouse on',
      'git remote set-url origin x', 'start-stop-daemon --start', "awk '{print $1}' /etc/passwd", 'dir /etc', 'for f in *.txt; do echo "$f"; done',
      'curl -w "%{http_code}" https://x/%20a%20b', 'FOO=bar make', 'net ads join -U x'
    ])
      expect(syntaxOfText(t), t).toBeNull();
    expect(syntaxOfText('#!/bin/bash\necho %PATH%')).toBe('sh');
  });

  it('the sessions decide when the text does not tell and they agree', () => {
    const ps = local('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo');
    const cmd = local('C:\\Windows\\System32\\cmd.exe');
    const ssh = createDefaultSession();
    expect(detectSyntax('ls')).toBe('sh');
    expect(detectSyntax('ls', [ps])).toBe('powershell');
    expect(detectSyntax('ls', [cmd])).toBe('cmd');
    expect(detectSyntax('ls', [cmd, ssh])).toBe('sh');
    expect(detectSyntax('Get-Date', [ssh])).toBe('powershell');
    expect(syntaxOfSession(local('/bin/zsh -l'))).toBe('sh');
    expect(syntaxOfSession(local(''), false)).toBe('powershell');
    expect(syntaxOfSession(local(''), true)).toBe('sh');
  });

  it('the snippet’s own choice wins; none is none', () => {
    expect(snippetLanguage({ syntax: 'cmd', text: 'Get-Date' })).toBe('cmd');
    expect(snippetLanguage({ syntax: 'none', text: 'Get-Date' })).toBeNull();
    expect(snippetLanguage({ syntax: 'auto', text: 'Get-Date' })).toBe('powershell');
  });

  it('tagged sessions: by id and through folders with their subfolders', () => {
    const s = (id: string, folder: string) => createDefaultSession({ id, folder });
    const all = [s('1', 'Prod'), s('2', 'Prod/EU'), s('3', 'Production'), s('4', '')];
    expect(taggedSessions({ sessionIds: ['4'], sessionFolders: ['Prod'] }, all).map((x) => x.id)).toEqual(['1', '2', '4']);
  });
});

describe('sh', () => {
  it('commands, also after sudo, pipes, && and $(', () => {
    expect(of('sudo -n systemctl restart nginx && journalctl -u nginx | tail -20', 'sh', 'command')).toEqual(['sudo', 'systemctl', 'journalctl', 'tail']);
    expect(of('echo $(date +%s)', 'sh', 'command')).toEqual(['echo', 'date']);
    expect(of('LANG=C sort x', 'sh', 'command')).toEqual(['sort']);
  });

  it('options, strings with variables inside, comments', () => {
    const t = 'grep -r --include="*.log" "user $USER" \'$HOME\' # find $it';
    expect(of(t, 'sh', 'option')).toEqual(['-r', '--include=']);
    expect(of(t, 'sh', 'variable')).toEqual(['$USER']);
    expect(of(t, 'sh', 'string')).toEqual(['"*.log"', '"user ', '"', "'$HOME'"]);
    expect(of(t, 'sh', 'comment')).toEqual(['# find $it']);
    expect(of('echo a#b', 'sh', 'comment')).toEqual([]);
  });

  it('keywords only where a command would be', () => {
    expect(of('for f in *.txt; do echo done; done', 'sh', 'keyword')).toEqual(['for', 'in', 'do', 'done']);
    expect(of('if [ -f x ]; then rm x; fi', 'sh', 'keyword')).toEqual(['if', 'then', 'fi']);
  });

  it('redirections', () => {
    expect(of('make > out.log 2>&1 && echo 2', 'sh', 'operator')).toEqual(['>', '2>&1', '&&']);
    expect(of('make > out.log 2>&1 && echo 2', 'sh', 'number')).toEqual(['2']);
  });

  it('placeholders, alone and inside strings', () => {
    expect(of('ssh {{user}}@{{host}} "tail -n {{?Lines:100}}"', 'sh', 'placeholder')).toEqual(['{{user}}', '{{host}}', '{{?Lines:100}}']);
  });
});

describe('PowerShell', () => {
  it('cmdlets, parameters, operators, variables', () => {
    const t = '$big = Get-ChildItem -Recurse | Where-Object { $_.Length -gt 1mb } # big ones';
    expect(of(t, 'powershell', 'command')).toEqual(['Get-ChildItem', 'Where-Object']);
    expect(of(t, 'powershell', 'option')).toEqual(['-Recurse']);
    expect(of(t, 'powershell', 'variable')).toEqual(['$big', '$_']);
    expect(of(t, 'powershell', 'operator')).toContain('-gt');
    expect(of(t, 'powershell', 'number')).toEqual(['1mb']);
    expect(of(t, 'powershell', 'comment')).toEqual(['# big ones']);
  });

  it('keywords and strings', () => {
    const t = "foreach ($f in $files) { if ($f) { \"x $f\" } else { '$f' } }";
    expect(of(t, 'powershell', 'keyword')).toEqual(['foreach', 'in', 'if', 'else']);
    expect(of(t, 'powershell', 'string')).toEqual(['"x ', '"', "'$f'"]);
    expect(of('Write-Host "a `"b`" $env:USERNAME"', 'powershell', 'variable')).toEqual(['$env:USERNAME']);
  });
});

describe('Command Prompt', () => {
  it('commands, options, variables, comments', () => {
    const t = '@echo off\nrem clean up\ndel /q "%TEMP%\\x.tmp" && dir /s C:\\a';
    expect(of(t, 'cmd', 'command')).toEqual(['echo', 'del', 'dir']);
    expect(of(t, 'cmd', 'option')).toEqual(['/q', '/s']);
    expect(of(t, 'cmd', 'variable')).toEqual(['%TEMP%']);
    expect(of(t, 'cmd', 'comment')).toEqual(['rem clean up']);
  });

  it('for and if', () => {
    const t = 'for %%f in (*.txt) do type %%f\nif not exist a.txt goto end\n:end';
    expect(of(t, 'cmd', 'variable')).toEqual(['%%f', '%%f']);
    expect(of(t, 'cmd', 'command')).toContain('type');
    for (const k of ['for', 'in', 'do', 'if', 'not', 'exist', ':end']) expect(of(t, 'cmd', 'keyword'), k).toContain(k);
  });
});

describe('the pieces', () => {
  it('joined are exactly the text, whatever it is', () => {
    const texts = [
      '', '\n', '"', "'", '$', '`', '\\', '%', '!', '^', '{{', '}}', '{{?', '{{host}', '@"', '@"\nx', "@'\nx\n'@", '<#', '<# a', '<# a #> b', '$(', '${', '"a\nb', "echo 'it''s'",
      '#', '/', '-', '=', ',', '>', '2>&1', '&', '\t x\r\ny', '日本語 "é" 🙂', 'cat <<EOF\n$x {{host}}\nEOF', 'a{{b}}c{{', '::', 'rem', '%~dp0', '%1 %* %%',
      '[int]$x=1;$y[0]', '{{?A:b c}}{{?D}}', '::x\n/ /a //', '}', '{ a; }', 'a=b=c'
    ];
    for (const lang of LANGUAGES)
      for (const t of texts) {
        const tokens = highlightSyntax(t, lang);
        expect(tokens.map((x) => x.text).join(''), `${lang}: ${JSON.stringify(t)}`).toBe(t);
        expect(tokens.every((x) => x.text.length > 0)).toBe(true);
      }
  });

  it('a long or odd text stays quick (no runaway expressions)', () => {
    const texts = [
      'echo "some text $USER" | grep -v x # note\n'.repeat(2000) + '"'.repeat(5001),
      ...[' ', '{{', '<#', '$x', '%a', '\n', '$a=', '@"\n'].map((x) => x.repeat(10_000))
    ];
    const start = performance.now();
    for (const t of texts) {
      syntaxOfText(t);
      for (const lang of LANGUAGES) highlightSyntax(t, lang);
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
