import { findPaths } from '../../src/renderer/src/fileLinks'

const paths = (s: string): string[] => findPaths(s).map((p) => p.path)

test.each([
  ['src/main/app.ts:12:5 error', ['src/main/app.ts']],
  ['at C:\\Users\\a\\x.ts:10', ['C:\\Users\\a\\x.ts']],
  ['open "C:\\Program Files\\a b\\c.txt" now', ['C:\\Program Files\\a b\\c.txt']],
  ['see /etc/nginx/nginx.conf.', ['/etc/nginx/nginx.conf']],
  ['~/notes and ./run.sh, ../up/x', ['~/notes', './run.sh', '../up/x']],
  ['(lib/a.js) [b/c.py]', ['lib/a.js', 'b/c.py']],
  ["don't touch /var/log/syslog, it's in use", ['/var/log/syslog']]
])('%s', (line, want) => {
  expect(paths(line)).toEqual(want)
})

test.each([
  'yes and/or no',
  'https://example.com/a/b.html',
  'cmd /help /s',
  '\\\\server\\share\\x.txt',
  '//server/share/x.txt',
  '"\\\\server\\share\\x.txt"',
  'readme.md',
  '12/23/2026 3/4'
])('no path in: %s', (line) => {
  expect(paths(line)).toEqual([])
})

test('positions cover exactly the path', () => {
  const s = 'x "/a b/c d.txt" src/y.ts:3'
  expect(findPaths(s).map((p) => s.slice(p.start, p.end))).toEqual(['/a b/c d.txt', 'src/y.ts'])
})
