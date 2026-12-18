import { Copy } from '@phosphor-icons/react'
import { useApp } from './ui'
export function CopyButton({ text, code = false }: { text: string; code?: boolean }) {
  const { toast } = useApp()
  return (
    <button
      title={code ? '复制代码' : '复制消息'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          toast('已复制。')
        } catch {
          toast('无法写入剪贴板，请手动选择复制。')
        }
      }}
    >
      <Copy />
      {code && '复制代码'}
    </button>
  )
}
