import { parentPort } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import type { ArchiveJob } from './archive'

// Production uses the self-contained CJS bundle. Source tests can start a
// worker from a clean checkout with just the existing tsx development loader.
async function start() {
  const loader = 'tsx/esm/api'
  const api: typeof import('./archive') =
    typeof __dirname === 'string'
      ? await import('./archive')
      : await (await import(loader)).tsImport('./archive.ts', pathToFileURL(process.argv[1]).href)
  const processJob = api.archiveProcessor()
  parentPort!.on('message', async (job: ArchiveJob) => {
    const result = await processJob(job)
    const bytes = 'value' in result && result.value instanceof Uint8Array ? result.value : undefined
    parentPort!.postMessage(
      result,
      bytes && bytes.byteLength === bytes.buffer.byteLength ? [bytes.buffer as ArrayBuffer] : [],
    )
  })
}
void start()
