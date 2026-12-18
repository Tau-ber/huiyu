// Keep module lookup inside src. The default resolver walks up the whole
// directory tree to discover packages, even for a bundle with no npm imports.
// On macOS that can stall on a protected parent of the project directory.
import { build, type BuildOptions } from 'esbuild'
import { readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const modules = new Set(
  readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')),
)
export function bundleMain(
  options: Pick<BuildOptions, 'entryPoints' | 'outdir' | 'outExtension' | 'stdin' | 'outfile' | 'logLevel'>,
) {
  return build({
    ...options,
    absWorkingDir: root,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    tsconfigRaw: readFileSync(join(root, 'tsconfig.json'), 'utf8'),
    plugins: [
      {
        name: 'local-typescript',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
            if (path === 'electron' || path.startsWith('node:')) return { path, external: true }
            const base =
              kind === 'entry-point'
                ? posix.normalize(path.split(sep).join('/'))
                : posix.join(posix.dirname(importer), path)
            const file = [base, base + '.ts', base + '/index.ts'].find((key) => modules.has(key))
            if (!file) throw new Error('找不到客户端源文件 ' + path + ' ' + importer)
            return { path: file, namespace: 'su7' }
          })
          builder.onLoad({ filter: /.*/, namespace: 'su7' }, ({ path }) => ({
            contents: readFileSync(join(root, path), 'utf8'),
            loader: 'ts',
          }))
        },
      },
    ],
  })
}
