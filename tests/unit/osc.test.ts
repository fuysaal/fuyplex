import {
  parseOsc52,
  parseOsc7,
  parseOsc777,
  parseOsc9,
  pasteLines,
  sanitizePaste
} from '../../src/renderer/src/osc'

test('OSC 9 is a notification, OSC 9;4 is progress (ConEmu)', () => {
  expect(parseOsc9('Build finished')).toEqual({ kind: 'notify', body: 'Build finished' })
  expect(parseOsc9('4;1;42')).toEqual({ kind: 'progress', state: 'normal', value: 42 })
  expect(parseOsc9('4;2;80')).toEqual({ kind: 'progress', state: 'error', value: 80 })
  expect(parseOsc9('4;3')).toEqual({ kind: 'progress', state: 'indeterminate', value: null })
  expect(parseOsc9('4;0')).toEqual({ kind: 'progress', state: 'none', value: null })
  expect(parseOsc9('4;1;250')).toEqual({ kind: 'progress', state: 'normal', value: 100 })
  expect(parseOsc9('')).toBeNull()
  // Prompt themes report the folder with 9;9 on every prompt: not a notification.
  expect(parseOsc9('9;"C:\\Users\\me"')).toEqual({ kind: 'cwd', path: 'C:\\Users\\me' })
  expect(parseOsc9('9;C:\\x')).toEqual({ kind: 'cwd', path: 'C:\\x' })
  expect(parseOsc9('12;foo')).toBeNull()
})

test('OSC 777 notify;title;body', () => {
  expect(parseOsc777('notify;Claude;Waiting for input')).toEqual({
    title: 'Claude',
    body: 'Waiting for input'
  })
  expect(parseOsc777('notify;Done')).toEqual({ title: 'Done', body: '' })
  expect(parseOsc777('other;x')).toBeNull()
})

test('OSC 52 writes the clipboard; reading it is never allowed', () => {
  const b64 = Buffer.from('ssh-ed25519 AAAA… çş').toString('base64')
  expect(parseOsc52(`c;${b64}`)).toBe('ssh-ed25519 AAAA… çş')
  expect(parseOsc52(`;${b64}`)).toBe('ssh-ed25519 AAAA… çş')
  expect(parseOsc52('c;?')).toBeNull()
  expect(parseOsc52('c;***')).toBeNull()
  expect(parseOsc52('c;' + 'A'.repeat(2_000_000))).toBeNull()
})

test('every line break runs a command, lone CR included', () => {
  expect(pasteLines('ls -la')).toBe(0)
  expect(pasteLines('curl x | sh\n')).toBe(1)
  expect(pasteLines('cd /tmp\r\nrm -rf x\r\n')).toBe(2)
  expect(pasteLines('a\rb')).toBe(1)
  expect(pasteLines('a\nb\nc')).toBe(2)
})

test('OSC 7 gives the current folder', () => {
  expect(parseOsc7('file://box/var/log')).toBe('/var/log')
  expect(parseOsc7('file:///home/me/My%20Docs')).toBe('/home/me/My Docs')
  expect(parseOsc7('file://pc/C:/Users/me')).toBe('/C:/Users/me')
  expect(parseOsc7('kitty-shell-cwd://h/tmp')).toBe('/tmp')
  expect(parseOsc7('http://x/y')).toBeNull()
  expect(parseOsc7('file://h/a%0Ab')).toBeNull()
  expect(parseOsc7('file://h/%E0%A4%A')).toBeNull()
})

test('pasted text loses control characters that could break out of bracketed paste', () => {
  expect(sanitizePaste('ls\x1b[201~rm -rf ~\n')).toBe('ls[201~rm -rf ~\n')
  expect(sanitizePaste('a\u009b201~b')).toBe('a201~b')
  expect(sanitizePaste('tab\there\r\nnext\x07\x00')).toBe('tab\there\r\nnext')
  expect(sanitizePaste('çğüş 日本 ✓')).toBe('çğüş 日本 ✓')
})
