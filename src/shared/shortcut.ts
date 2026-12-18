// One opt-in shortcut shared by the main process and the settings panel.
export const accelerator = 'CommandOrControl+Shift+Y'
export function shortcutLabel(mac: boolean) {
  return accelerator.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replaceAll('+', ' + ')
}
