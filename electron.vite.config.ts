import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Dev only: the React refresh preamble is an inline script and HMR uses a websocket,
// so the dev server page gets a relaxed CSP. Production builds keep the strict meta tag.
const devCsp = {
  name: 'fuyplex-dev-csp',
  apply: 'serve' as const,
  transformIndexHtml: (html: string): string =>
    html.replace(
      /(http-equiv="Content-Security-Policy"\s+content=")[^"]*"/,
      `$1default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:*"`
    )
}

export default defineConfig({
  main: {
    // Minify the main process too (electron-vite leaves it unminified by default).
    build: {
      minify: true,
      rollupOptions: {
        input: { index: resolve('src/main/index.ts'), cliEntry: resolve('src/main/cli/entry.ts') },
        output: { chunkFileNames: '[name]-[hash].js' }
      }
    }
  },
  preload: {
    build: { minify: true }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), devCsp]
  }
})
