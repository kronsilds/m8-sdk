// Library build: one file per source module (dist/engine/keys.js, ...), every module an entry so all of its
// exports stay, whether or not index.ts uses them. Apps import '@yam8d/m8-sdk' or a deep path such as
// '@yam8d/m8-sdk/engine/keys' and share one copy of the code.
import { readdirSync } from 'node:fs'
import { sep } from 'node:path'
import { defineConfig } from 'vite'

const entries = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(sep).join('/'))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
  .map((file) => `src/${file}`)

export default defineConfig({
  build: {
    lib: {
      entry: entries,
      formats: ['es'],
    },
    sourcemap: true,
    rollupOptions: {
      external: ['post-me'],
      preserveEntrySignatures: 'strict',
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
      },
    },
  },
})
