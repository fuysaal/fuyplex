// electron-builder afterPack: the packaged macOS app must carry an executable
// node-pty spawn-helper, or no terminal can start. Fixes the bit and fails the
// build if the helper is missing, so a broken app is never produced.
// Windows: keeps elevate.exe out of the portable package (nsis has an option for it).
const fs = require('node:fs')
const path = require('node:path')
const { fixPtyPerms } = require('./pty-perms.cjs')

exports.default = async function afterPack(context) {
  for (const target of context.targets ?? []) {
    if (target.name === 'portable') target.options.packElevateHelper = false
  }
  if (context.electronPlatformName !== 'darwin') return
  const app = fs.readdirSync(context.appOutDir).find((n) => n.endsWith('.app'))
  if (!app) throw new Error(`afterPack: no .app in ${context.appOutDir}`)
  const ptyDir = path.join(
    context.appOutDir,
    app,
    'Contents/Resources/app.asar.unpacked/node_modules/node-pty'
  )
  const fixed = fixPtyPerms(ptyDir)
  if (fixed.length === 0) throw new Error(`afterPack: node-pty spawn-helper not found in ${ptyDir}`)
  for (const f of fixed) {
    if ((fs.statSync(f).mode & 0o111) === 0) throw new Error(`afterPack: ${f} is not executable`)
    console.log(`  • spawn-helper executable: ${path.relative(context.appOutDir, f)}`)
  }
}
