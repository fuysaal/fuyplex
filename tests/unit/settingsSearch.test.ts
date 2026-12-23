import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS } from '../../src/shared/settingsDefaults'
import type { Settings } from '../../src/shared/types'
import {
  SETTINGS_INDEX,
  searchSettings
} from '../../src/renderer/src/components/settings/searchIndex'

const DIR = path.resolve('src/renderer/src/components/settings')
const FILES: Record<string, string> = {
  General: 'GeneralPane',
  Appearance: 'AppearancePane',
  Prompt: 'PromptPane',
  Connections: 'ConnectionsPane',
  Features: 'FeaturesPane',
  Security: 'SecurityPane',
  Shortcuts: 'ShortcutsPane',
  Snippets: 'SnippetsPane',
  Workspaces: 'WorkspacesPane',
  'SSH keys': 'KeysPane',
  'Import / Export': 'BackupPane',
  Update: 'UpdatePane',
  About: 'AboutPane'
}
/** The pane's source as one line of text, JSX entities decoded. */
const source = (pane: string): string =>
  fs
    .readFileSync(path.join(DIR, FILES[pane] + '.tsx'), 'utf8')
    .replace(/\{' '\}/g, ' ')
    .replace(/&apos;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')

/** Labels a pane shows next to a control (what someone would look for). */
function labelsOf(pane: string): string[] {
  const src = fs.readFileSync(path.join(DIR, FILES[pane] + '.tsx'), 'utf8')
  const out: string[] = []
  for (const m of src.matchAll(/\blabel="([^"]+)"/g)) out.push(m[1])
  for (const m of src.matchAll(/\blabel='([^']+)'/g)) out.push(m[1])
  for (const m of src.matchAll(
    /<label(?: className="[^"]*")?>\s*(?:<input[\s\S]*?\/>\s*)?([^<{]+)/g
  )) {
    const t = m[1].replace(/\s+/g, ' ').trim()
    if (t) out.push(t.replace(/&apos;/g, "'").replace(/&gt;/g, '>'))
  }
  return out
}
// Accessible names of parts of a control, not settings of their own.
const NOT_SETTINGS = new Set([
  'Colour preview',
  'Custom accent colour',
  'Prompt preview',
  'Pattern',
  'Colour',
  'Remove rule',
  'Master password state',
  'Current master password',
  'New master password',
  'Repeat the master password'
])

describe('settings search', () => {
  it('every entry is really in its pane', () => {
    for (const e of SETTINGS_INDEX) expect(source(e.pane), `${e.pane}: ${e.text}`).toContain(e.text)
  })

  it('every setting of the panes with a Save button can be found', () => {
    for (const pane of ['General', 'Appearance', 'Prompt', 'Features', 'Security']) {
      for (const label of labelsOf(pane)) {
        if (NOT_SETTINGS.has(label)) continue
        const found = SETTINGS_INDEX.some((e) => e.pane === pane && label.startsWith(e.text))
        expect(found, `${pane}: "${label}" is not in searchIndex.ts`).toBe(true)
      }
    }
  })

  it('finds by label words and by the words people use', () => {
    expect(searchSettings('pageant')[0].text).toBe('SSH agent')
    expect(searchSettings('font').map((e) => e.text)).toEqual(
      expect.arrayContaining(['Font', 'Font size'])
    )
    expect(searchSettings('crash').map((e) => e.text)).toContain('Keep a local error report')
    expect(searchSettings('dark mode')[0].text).toBe('Theme')
    expect(searchSettings('   ')).toEqual([])
    expect(searchSettings('zzzz-nothing')).toEqual([])
  })

  it('leaves out a setting its pane does not show now', () => {
    const found = (q: string, s: Partial<Settings>): string[] =>
      searchSettings(q, { ...DEFAULT_SETTINGS, ...s }).map((e) => e.text)
    const cases: Array<[string, Partial<Settings>, Partial<Settings>]> = [
      ['Ollama port', { aiEnabled: true }, { aiEnabled: false }],
      ['Editor', { remoteEditEnabled: true }, { remoteEditEnabled: false }],
      ['Editor', { remoteEditEnabled: true }, { remoteEditEnabled: true, sftpEnabled: false }],
      ['Highlighting rules', { highlightEnabled: true }, { highlightEnabled: false }],
      ['Days to keep', { logRetention: 'custom' }, { logRetention: 'none' }],
      ['Template', { promptStyle: 'custom' }, { promptStyle: 'shell' }]
    ]
    for (const [text, on, off] of cases) {
      expect(found(text, on)).toContain(text)
      expect(found(text, off)).not.toContain(text)
    }
    const pwm = searchSettings('keepass', { ...DEFAULT_SETTINGS, passwordManagersEnabled: false })
    expect(pwm.map((e) => e.pane)).toEqual(['Features'])
  })
})
