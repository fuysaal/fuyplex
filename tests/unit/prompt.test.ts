import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { expect, test } from 'vitest'
import {
  bashPS1,
  shortHost,
  cmdPrompt,
  isPromptTemplate,
  parseTemplate,
  powershellPrompt,
  previewPrompt,
  promptParts
} from '../../src/shared/prompt'

const fixed = { user: 'test-user', host: 'test-host' }

test('templates split into text and tokens; unknown words stay text', () => {
  expect(parseTemplate('{user}@{host} {foo} {dir}$')).toEqual([
    { token: 'user' },
    { text: '@' },
    { token: 'host' },
    { text: ' {foo} ' },
    { token: 'dir' },
    { text: '$' }
  ])
  expect(parseTemplate('')).toEqual([])
})

test('styles pick a preset, the custom template, or none', () => {
  expect(promptParts({ promptStyle: 'shell', promptTemplate: 'x' })).toBeNull()
  expect(promptParts({ promptStyle: 'custom', promptTemplate: '  ' })).toBeNull()
  const mac = promptParts({ promptStyle: 'macos', promptTemplate: '' })!
  expect(previewPrompt(mac, { user: 'u', host: 'h', cwd: '~/a/b', dir: 'b', time: 't' })).toBe(
    'u@h b % '
  )
  expect(isPromptTemplate('a'.repeat(201))).toBe(false)
  expect(isPromptTemplate('a\nb')).toBe(false)
})

test('bash: tokens become PS1 escapes, literal text is never expanded', () => {
  const parts = parseTemplate('{user}@{host}:{cwd}$ ')
  expect(bashPS1(parts, false, null)).toBe('\\u@\\h:\\w\\$ ')
  expect(bashPS1(parts, false, fixed)).toBe('test-user@test-host:\\w\\$ ')
  expect(bashPS1(parseTemplate('$(rm -rf ~) `x` !1 \\'), false, null)).toBe(
    '\\$(rm -rf ~) \\`x\\` !!1 \\\\'
  )
  expect(bashPS1(parseTemplate('{dir}'), true, null)).toBe('\\[\\e[1;34m\\]\\W\\[\\e[0m\\]')
})

test('cmd: special characters become $ codes', () => {
  expect(cmdPrompt(parseTemplate('{user}@{host} {cwd}>'), false, fixed)).toBe(
    'test-user@test-host$S$P$G'
  )
  expect(cmdPrompt(parseTemplate('a|b&c(d)=e$'), false, fixed)).toBe('a$Bb$Ac$Cd$F$Qe$$')
  expect(cmdPrompt(parseTemplate('{cwd}'), true, fixed)).toBe('$E[1;34m$P$E[0m')
})

test("PowerShell: literals are single-quoted with '' escapes", () => {
  const expr = powershellPrompt(parseTemplate("it's {user}"), false, fixed)
  expect(expr).toBe("('it''s ') + ('test-user')")
  expect(powershellPrompt([], false, fixed)).toBe("''")
})

test('PowerShell: a curly quote, which also ends a string there, cannot start a command', () => {
  for (const c of ['\u2018', '\u2019', '\u201a', '\u201b'])
    expect(powershellPrompt(parseTemplate(`x${c}); calc; (${c}y`), false, fixed)).toBe(
      `('x${c}${c}); calc; (${c}${c}y')`
    )
})

test.runIf(process.platform === 'win32')(
  'real PowerShell prints such a template as text',
  () => {
    const text = 'x\u2019); Write-Output PWNED; (\u2019y'
    const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${powershellPrompt(parseTemplate(text), false, fixed)}`
    const out = execFileSync(
      path.join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8' }
    )
    expect(out.trim()).toBe(text)
  },
  30000
)

test('the prompt host is the short name, as \\h and zsh %m show it', () => {
  expect(shortHost('Mac-Mini.local')).toBe('mac-mini')
  expect(shortHost('build01.corp.example')).toBe('build01')
  expect(shortHost('DESKTOP-1')).toBe('desktop-1')
})
