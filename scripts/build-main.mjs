import { bundleMain } from './desktop-bundle.ts'

await bundleMain({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts', 'src/main/archive-worker.ts'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'info',
})
