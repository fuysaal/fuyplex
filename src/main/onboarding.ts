/**
 * The Welcome window shows once per profile: onboarding.json records that it was
 * finished or skipped. Tests skip it unless they ask for it (FUYPLEX_E2E_WELCOME).
 */
import fs from 'node:fs'
import path from 'node:path'

export class Onboarding {
  private readonly file: string
  constructor(
    dir: string,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {
    this.file = path.join(dir, 'onboarding.json')
  }

  shouldWelcome(): boolean {
    if (this.env.FUYPLEX_E2E && !this.env.FUYPLEX_E2E_WELCOME) return false
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { welcomeDone?: unknown }
      return v.welcomeDone !== true
    } catch {
      return true
    }
  }

  done(version: string): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(
        this.file,
        JSON.stringify({ welcomeDone: true, version, at: new Date().toISOString() }) + '\n'
      )
    } catch (err) {
      console.error('onboarding: could not save', err)
    }
  }
}
