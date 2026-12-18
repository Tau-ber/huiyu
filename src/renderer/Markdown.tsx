import { Children, isValidElement, memo, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { CopyButton } from './CopyButton'
function textContent(v: ReactNode): string {
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (isValidElement<{ children: ReactNode }>(v)) return textContent(v.props.children)
  return Array.isArray(v) ? Children.toArray(v).map(textContent).join('') : ''
}
export default memo(function Body({ content }: { content: string }) {
  return (
    <Markdown
      skipHtml
      remarkPlugins={[gfm]}
      components={{
        a: ({ children }) => <span>{children}</span>,
        img: ({ alt }) => <span>{alt}</span>,
        pre: ({ children }) => (
          <div className="code">
            <CopyButton code text={textContent(children).replace(/\n$/, '')} />
            <pre>{children}</pre>
          </div>
        ),
        table: ({ children }) => (
          <div className="table">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {content}
    </Markdown>
  )
})
