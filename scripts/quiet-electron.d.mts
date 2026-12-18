export const electron: Pick<typeof import('playwright')._electron, 'launch'>
export function checkImage(entry: string): void
export function testProfile(path: string): string
export function quietStatus(app: import('playwright').ElectronApplication): Promise<{
  created: number
  shown: number
  focused: number
  visible: boolean
  focus: boolean
  focusable: boolean
}>
