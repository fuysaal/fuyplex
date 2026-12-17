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

const fixed = { user: 'fuysal', host: 'fuysaal' }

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
  expect(bashPS1(parts, false, fixed)).toBe('fuysal@fuysaal:\\w\\$ ')
  expect(bashPS1(parseTemplate('$(rm -rf ~) `x` !1 \\'), false, null)).toBe(
    '\\$(rm -rf ~) \\`x\\` !!1 \\\\'
  )
  expect(bashPS1(parseTemplate('{dir}'), true, null)).toBe('\\[\\e[1;34m\\]\\W\\[\\e[0m\\]')
})

test('cmd: special characters become $ codes', () => {
  expect(cmdPrompt(parseTemplate('{user}@{host} {cwd}>'), false, fixed)).toBe(
    'fuysal@fuysaal$S$P$G'
  )
  expect(cmdPrompt(parseTemplate('a|b&c(d)=e$'), false, fixed)).toBe('a$Bb$Ac$Cd$F$Qe$$')
  expect(cmdPrompt(parseTemplate('{cwd}'), true, fixed)).toBe('$E[1;34m$P$E[0m')
})

test("PowerShell: literals are single-quoted with '' escapes", () => {
  const expr = powershellPrompt(parseTemplate("it's {user}"), false, fixed)
  expect(expr).toBe("('it''s ') + ('fuysal')")
  expect(powershellPrompt([], false, fixed)).toBe("''")
})

test('the prompt host is the short name, as \\h and zsh %m show it', () => {
  expect(shortHost('Mac-Mini.local')).toBe('mac-mini')
  expect(shortHost('build01.corp.example')).toBe('build01')
  expect(shortHost('DESKTOP-1')).toBe('desktop-1')
})
