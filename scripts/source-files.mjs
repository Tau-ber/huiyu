const allowed =
  /^(?:scripts\/observe-background\.swift|scripts\/check-input-host\.c|scripts\/quiet-(?:main\.cjs|electron\.d\.mts)|(?:src|tests|scripts)\/[\w./-]+\.(?:ts|tsx|mjs|css)|build\/icon\.(?:icns|ico)|docs\/(?:[\w.-]+\.md|screens\/[\w.-]+\.png)|public\/[\w./-]+\.(?:png|svg|webp|woff2?))$/
export const directories = ['src', 'scripts', 'tests', 'build', 'public', 'docs']
export const files = [
  'package.json',
  'package-lock.json',
  'AGENTS.md',
  'LICENSE',
  'NOTICE.md',
  'CLA.md',
  'README.md',
  'STATUS.md',
  '.prettierrc',
  '.gitignore',
  '.gitattributes',
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
]

export function localOnly(folder, entry) {
  return (
    entry === '.DS_Store' ||
    (folder === 'docs' && (/^v\d+\.\d+$/.test(entry) || entry === 'test-output.txt'))
  )
}

export function sourceFile(key) {
  if (files.includes(key)) return true
  if (key.split('/').some((part) => !part || part.startsWith('.'))) return false
  return (
    key === 'docs/key-layouts.example.json' ||
    key === 'docs/mail-layout.example.json' ||
    key === 'docs/reply-layout.example.json' ||
    allowed.test(key)
  )
}
