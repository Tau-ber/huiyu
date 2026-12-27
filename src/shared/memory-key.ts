const alias =
  /^(?:你好[，,！! ]*)?(?:以后|今后)?(?:请|可以)?(?:叫我|我叫|称呼我为?|我的名字是|我的昵称是)\s*[“「"']?([\p{L}\p{N}_-]{1,32}?)[”」"']?\s*[吧呀啊]?$/u
export function normalized(text: string) {
  const trimmed = text
    .normalize('NFKC')
    .trim()
    .replace(/[。.！!，,；;\s]+$/, '')
  const name = trimmed.match(alias)?.[1]
  return name ? '叫我 ' + name : trimmed
}

export function memoryKey(text: string) {
  return normalized(text).replace(/\s+/g, '').toLowerCase()
}
