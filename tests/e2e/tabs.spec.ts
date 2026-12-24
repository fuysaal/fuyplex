import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openGroup } from '../helpers/settingsGroups'
import { cdSystem, echoPwd, systemPromptRe, whereSystem } from '../helpers/sh'
import { waitForShell } from '../helpers/shellReady'

let app: ElectronApplication
let page: Page
let tmp: string

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-e2e-tabs-'))
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FUYPLEX_USER_DATA: tmp, FUYPLEX_E2E: '1' }
  })
  page = await app.firstWindow()
  await waitForShell(page)
})

test.afterAll(async () => {
  await app.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const order = (): Promise<string[]> =>
  page.locator('.tabs [data-tab]').evaluateAll((els) => els.map((e) => e.dataset.tab!))

/** Text of the terminal that has focus, lower-cased. */
const focusedText = (): Promise<string> =>
  page.evaluate(() => {
    type Buf = { length: number; getLine(i: number): { translateToString(t: boolean): string } }
    const terms = (
      window as unknown as {
        __fuyplexTerms: Map<string, { element?: HTMLElement; buffer: { active: Buf } }>
      }
    ).__fuyplexTerms
    const t = [...terms.values()].find((x) => x.element?.contains(document.activeElement))
    if (!t) return ''
    const b = t.buffer.active
    return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true))
      .join('\n')
      .toLowerCase()
  })

const run = async (cmd: string): Promise<void> => {
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
}

test('a new tab opens in the folder of the one in front', async () => {
  await page.locator('.tab-pane.active .xterm').click()
  await run(cdSystem)
  await expect.poll(focusedText).toMatch(systemPromptRe)
  await page.keyboard.press('ControlOrMeta+T')
  await expect(page.locator('.tabs [data-tab]')).toHaveCount(2)
  await expect.poll(focusedText, { timeout: 30_000 }).toMatch(systemPromptRe)
  await run(echoPwd)
  await expect.poll(focusedText).toContain(whereSystem)
})

test('with the setting off a new tab starts in its own folder', async () => {
  await page.keyboard.press('ControlOrMeta+,')
  const box = page.getByLabel('Open new tabs in the same folder')
  await openGroup(page.locator('.settings-window'), 'Opening hosts')
  // The group unfolds and then scrolls into view; a click in between can miss the box.
  await page.waitForTimeout(700)
  await box.uncheck()
  await page.locator('.settings-window').getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.settings-window').getByText('Saved', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await page.locator('.tab-pane.active .xterm').click()
  const tabs = page.locator('.tabs [data-tab]')
  const before = await tabs.count()
  await page.keyboard.press('ControlOrMeta+T')
  await expect(tabs).toHaveCount(before + 1)
  await expect.poll(focusedText, { timeout: 30_000 }).toMatch(/ps [a-z]:\\|[$%#] ?$/m)
  expect(await focusedText()).not.toMatch(systemPromptRe)
})

test('dragging a tab reorders it; its terminal keeps text and focus', async () => {
  while ((await order()).length < 3) {
    const n = (await order()).length
    await page.keyboard.press('ControlOrMeta+T')
    await expect(page.locator('.tabs [data-tab]')).toHaveCount(n + 1)
  }
  await expect.poll(focusedText, { timeout: 30_000 }).toMatch(/ps [a-z]:\\|[$%#] ?$/m)
  await run('echo keep-me')
  await expect.poll(focusedText).toMatch(/\nkeep-me/)
  const [a, b, c] = await order()
  const from = (await page.locator(`[data-tab="${c}"]`).boundingBox())!
  const to = (await page.locator(`[data-tab="${a}"]`).boundingBox())!
  await page.mouse.move(from.x + 30, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 12 })
  await page.mouse.move(to.x + 8, to.y + to.height / 2, { steps: 4 })
  await expect(page.locator('.tab.dragging')).toHaveCount(1)
  await page.screenshot({ path: test.info().outputPath('drag.png') })
  await page.mouse.up()
  await expect(page.locator('.tab.dragging')).toHaveCount(0)
  expect(await order()).toEqual([c, a, b])

  await page.locator('.tab-pane.active .xterm').click()
  await run('echo after-move')
  await expect.poll(focusedText).toMatch(/\nafter-move/)
  expect(await focusedText()).toContain('keep-me')

  // The same from the keyboard; the terminal stays focused.
  await page.keyboard.press('ControlOrMeta+Shift+PageDown')
  await expect.poll(order).toEqual([a, c, b])
  await run('echo by-key')
  await expect.poll(focusedText).toMatch(/\nby-key/)
  await page.keyboard.press('ControlOrMeta+Shift+PageUp')
  await expect.poll(order).toEqual([c, a, b])
})

test('a group opens in tabs or side by side', async () => {
  await page.evaluate(async () => {
    for (let i = 1; i <= 4; i++)
      await window.fuyplex.saveHost({
        protocol: 'ssh',
        name: `web-${i}`,
        host: '127.0.0.1',
        port: 1,
        username: 'ops',
        group: 'Team',
        auth: 'password',
        keyPath: null,
        secret: 'not-a-real-one'
      } as never)
  })
  await page.reload()
  await waitForShell(page)
  const before = await page.locator('.tabs [data-tab]').count()
  await page.locator('.titlebar').getByRole('button', { name: 'Hosts' }).click()
  const header = page.locator('.sidebar .host-group[data-group="Team"] .group-header')

  await header.click({ button: 'right' })
  await page.screenshot({ path: test.info().outputPath('group-menu.png') })
  await page.getByRole('menu').getByRole('button', { name: 'Open all side by side' }).click()
  await expect(page.locator('.tabs [data-tab]')).toHaveCount(before + 1)
  await expect(page.locator('.tab-pane.active .xterm')).toHaveCount(4)
  await page.screenshot({ path: test.info().outputPath('group-panes.png') })

  await header.click({ button: 'right' })
  await page.getByRole('menu').getByRole('button', { name: 'Open all in tabs (4)' }).click()
  await expect(page.locator('.tabs [data-tab]')).toHaveCount(before + 5)
  await page.screenshot({ path: test.info().outputPath('group-tabs.png') })
})
