import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Onboarding } from '../../src/main/onboarding'

const dir = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'fuyplex-onb-'))

describe('onboarding', () => {
  it('welcomes a new profile once', () => {
    const d = dir()
    const o = new Onboarding(d, {})
    expect(o.shouldWelcome()).toBe(true)
    o.done('0.6.0')
    expect(new Onboarding(d, {}).shouldWelcome()).toBe(false)
  })

  it('a broken file welcomes again instead of failing', () => {
    const d = dir()
    fs.writeFileSync(path.join(d, 'onboarding.json'), '{nope')
    expect(new Onboarding(d, {}).shouldWelcome()).toBe(true)
  })

  it('tests skip it unless they ask for it', () => {
    const d = dir()
    expect(new Onboarding(d, { FUYPLEX_E2E: '1' }).shouldWelcome()).toBe(false)
    expect(new Onboarding(d, { FUYPLEX_E2E: '1', FUYPLEX_E2E_WELCOME: '1' }).shouldWelcome()).toBe(
      true
    )
  })
})
