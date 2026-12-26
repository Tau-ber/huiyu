import { bundleMain } from './desktop-bundle.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { frontendNotices } from './notices.ts'

await bundleMain({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts', 'src/main/archive-worker.ts'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'info',
})

const notices = new URL('../dist/THIRD_PARTY_NOTICES.md', import.meta.url)
await writeFile(notices, frontendNotices(await readFile(notices, 'utf8'), true))
