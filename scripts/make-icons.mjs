// Renders build/icon.svg (the Fuyplex mark, mirrored by src/renderer/src/components/Logo.tsx)
// into the app icons. Local only: run `node scripts/make-icons.mjs` after changing the mark.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import pngToIco from 'png-to-ico'

const svg = readFileSync('build/icon.svg', 'utf8')
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- plain JS script
const render = (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()

writeFileSync('build/icon.png', render(512))
copyFileSync('build/icon.png', 'resources/icon.png')
const ico = await pngToIco([256, 128, 64, 48, 32, 16].map(render))
writeFileSync('build/icon.ico', ico)
console.log('wrote build/icon.png, build/icon.ico, resources/icon.png')
