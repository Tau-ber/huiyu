import { trialId } from './trial-id.ts'

export const displayName = trialId ? '洄语 · 本机试用 ' + trialId.slice(0, 7) : '洄语 Huiyu'
export const appFileName = 'Huiyu'
export const bundleId = trialId ? 'local.su7.companion.trial.' + trialId : 'local.su7.companion'

// This value owns pre-rename chat history, key settings and encrypted credentials.
// It must remain stable even if the app's display name or binary changes again.
export const profileName = 'SU7 Companion'
