// A display hint for identical letters. Never use this number to select a reply.
export function MailNumber({ value }: { value?: number }) {
  if (value === undefined) return null
  return (
    <span className="mail-number" title="本次运行的收件序号" aria-label={'本次收件第 ' + value + ' 封'}>
      #{value}
    </span>
  )
}
