import { localPath, type PathContext } from '../../src/main/sessions/localPath'

const win = (kind: PathContext['kind'], more: Partial<PathContext> = {}): PathContext => ({
  kind,
  platform: 'win32',
  home: 'C:\\Users\\me',
  exists: () => true,
  ...more
})

test.each([
  ['pwsh', 'src/a.ts', 'C:\\p', 'C:\\p\\src\\a.ts'],
  ['pwsh', '~/x', null, 'C:\\Users\\me\\x'],
  ['cmd', 'D:/a/../b', null, 'D:\\b'],
  ['gitbash', '/c/Users/me/x', null, 'C:\\Users\\me\\x'],
  ['gitbash', './x', '/C:/p', 'C:\\p\\x'],
  ['bash', '/cygdrive/d/x/y', null, 'D:\\x\\y'],
  ['pwsh', 'src/a.ts', null, null],
  ['pwsh', 'src/a.ts', '\\\\evil\\share', null],
  ['pwsh', '\\\\evil\\share\\x', 'C:\\p', null],
  ['pwsh', '//evil/share/x', 'C:\\p', null],
  ['pwsh', '\\\\?\\C:\\x', 'C:\\p', null],
  ['pwsh', 'C:\\x"y', 'C:\\p', null],
  ['pwsh', 'C:\\x.txt:stream', 'C:\\p', null]
] as const)('%s: %s in %s', async (kind, p, cwd, want) => {
  expect(await localPath(p, cwd, win(kind))).toBe(want)
})

test('a file that does not exist is not returned', async () => {
  expect(await localPath('C:\\x', null, win('pwsh', { exists: () => false }))).toBeNull()
})

describe('WSL', () => {
  const run = async (
    p: string,
    cwd: string | null,
    answer: string,
    exists = true
  ): Promise<{ args: string[] | null; got: string | null }> => {
    let args: string[] | null = null
    const got = await localPath(
      p,
      cwd,
      win('wsl', {
        wslArgs: ['--distribution', 'U'],
        exists: () => exists,
        wsl: async (a) => ((args = a), answer + '\n')
      })
    )
    return { args, got }
  }
  const FILE = '\\\\wsl.localhost\\U\\srv\\a.ts'

  test('asks the distribution for the Windows name', async () => {
    const r = await run('a.ts', '/srv', FILE)
    expect(r.args).toEqual(['--distribution', 'U', '--exec', 'wslpath', '-aw', '/srv/a.ts'])
    expect(r.got).toBe(FILE)
  })
  test('~ is the home folder over there', async () => {
    const r = await run('~/a', null, FILE)
    expect(r.args?.slice(2)).toEqual(['--cd', '~', '--exec', 'wslpath', '-aw', './a'])
  })
  test('refuses other servers, missing files and unknown folders', async () => {
    expect((await run('/mnt/x/a', null, '\\\\evil\\share\\a')).got).toBeNull()
    expect((await run('/srv/a', null, FILE, false)).got).toBeNull()
    expect((await run('a/b.ts', null, FILE)).args).toBeNull()
  })
})

test('macOS and Linux', async () => {
  const ctx: PathContext = { kind: 'zsh', platform: 'linux', home: '/home/me', exists: () => true }
  expect(await localPath('~/x', null, ctx)).toBe('/home/me/x')
  expect(await localPath('../x', '/a/b', ctx)).toBe('/a/x')
  expect(await localPath('x/y.c', null, ctx)).toBeNull()
})
