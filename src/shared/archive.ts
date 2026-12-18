import type { PortablePhrase } from './phrase-transfer'
import type { PhraseScope } from './phrases'

export type Appearance = { avatarUrl?: string; backgroundUrl?: string }
export type PhotoSlot = 'avatar' | 'background'
export type ArchiveCommand = { op: 'archive'; person: string } & (
  | { action: 'photo' | 'reset'; slot: PhotoSlot }
  | { action: 'backup' | 'preview' }
  | { action: 'protect'; password: string; scopes?: PhraseScope[] }
  | { action: 'mergePhrases'; token: string; indices: number[] }
  | { action: 'unlock'; token: string; password: string }
  | { action: 'cancel' | 'restore'; token: string }
)

export function validArchivePassword(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 256 &&
    Array.from(value).length >= 12 &&
    !!value.trim() &&
    !/[\uD800-\uDFFF]/u.test(value)
  )
}

export type ArchivePreview =
  | { locked: true; token: string }
  | {
      locked?: false
      token: string
      created: number
      name: string
      subtitle: string
      prompt: string
      rooms: number
      messages: number
      memories: number
      candidates: number
      avatar: boolean
      background: boolean
      phrases?: PortablePhrase[]
    }
