// Main process only. Recipient routing tokens never cross the preload bridge.
export interface BotCredential {
  id: string
  secret: string
}
export interface Incoming {
  key: string
  expiresAt?: number
  peer: string
  thread?: string
  author: string
  group: boolean
  text: string
  reply: (text: string, signal: AbortSignal) => Promise<void>
}
export interface BotHooks {
  signal: AbortSignal
  status: (label: string) => void
  qr: (content: string) => void
  pin?: (retry: boolean) => Promise<string>
  ready: (credential: BotCredential) => void
  incoming: (message: Incoming) => void
}
export type Connector = (credential: BotCredential | undefined, hooks: BotHooks) => Promise<void>

// Explicit deadline rejection is different from an uncertain network result.
export class ReplyExpired extends Error {}
