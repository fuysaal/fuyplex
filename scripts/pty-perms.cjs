// node-pty starts shells on macOS through a small `spawn-helper` program. Its
// npm prebuilds can arrive without the execute bit; then every terminal tab
// fails with "posix_spawnp failed". This makes each spawn-helper executable.
// Used by `npm install` (postinstall) and by electron-builder's afterPack hook.
const fs = require('node:fs')
const path = require('node:path')

/** Makes every node-pty spawn-helper under `ptyDir` executable; returns their paths. */
function fixPtyPerms(ptyDir) {
  const fixed = []
  for (const sub of ['prebuilds', path.join('build', 'Release')]) {
    const base = path.join(ptyDir, sub)
    if (!fs.existsSync(base)) continue
    const dirs = sub === 'prebuilds' ? fs.readdirSync(base).map((d) => path.join(base, d)) : [base]
    for (const dir of dirs) {
      const helper = path.join(dir, 'spawn-helper')
      if (!fs.existsSync(helper)) continue
      fs.chmodSync(helper, 0o755)
      fixed.push(helper)
    }
  }
  return fixed
}

module.exports = { fixPtyPerms }

if (require.main === module && process.platform !== 'win32') {
  const fixed = fixPtyPerms(path.join(__dirname, '..', 'node_modules', 'node-pty'))
  for (const f of fixed)
    console.log(`spawn-helper made executable: ${path.relative(process.cwd(), f)}`)
}
