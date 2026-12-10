import type { Components } from "react-markdown"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

interface MarkdownTextProps {
  text?: string | null
  className?: string
}

const components: Components = {
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    )
  },
}

export function MarkdownText({ text, className }: MarkdownTextProps) {
  return (
    <div className={className ? `markdown-text ${className}` : "markdown-text"}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {text ?? ""}
      </ReactMarkdown>
    </div>
  )
}
