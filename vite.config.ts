import { defineConfig } from 'vite'

// Bundle locally so that the file:// renderer never loads remote code or fonts.
export default defineConfig({
  build: { license: { fileName: 'THIRD_PARTY_NOTICES.md' } },
})
