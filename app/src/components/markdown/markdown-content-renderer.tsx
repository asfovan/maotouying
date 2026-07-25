import ReactMarkdown from "react-markdown"
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly"
import remarkGfm from "remark-gfm"
import { openExternalUrl } from "@/lib/open-external-url"

interface MarkdownContentRendererProps {
  content: string
  preserveSoftBreaks?: boolean
}

export function MarkdownContentRenderer({
  content,
  preserveSoftBreaks = false,
}: MarkdownContentRendererProps) {
  return (
    <div className="max-w-none space-y-4 text-sm leading-7 text-foreground">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkCjkFriendly]}
        components={{
          h1: ({ children, ...props }) => (
            <h1 className="mt-6 border-b pb-2 text-3xl font-semibold tracking-tight first:mt-0" {...props}>
              {children}
            </h1>
          ),
          h2: ({ children, ...props }) => (
            <h2 className="mt-6 border-b pb-2 text-2xl font-semibold tracking-tight first:mt-0" {...props}>
              {children}
            </h2>
          ),
          h3: ({ children, ...props }) => (
            <h3 className="mt-5 text-xl font-semibold tracking-tight first:mt-0" {...props}>
              {children}
            </h3>
          ),
          p: ({ children, ...props }) => (
            <p className="whitespace-pre-wrap break-words" {...props}>
              {children}
            </p>
          ),
          ul: ({ children, ...props }) => (
            <ul className="list-disc space-y-1 pl-6" {...props}>
              {children}
            </ul>
          ),
          ol: ({ children, ...props }) => (
            <ol className="list-decimal space-y-1 pl-6" {...props}>
              {children}
            </ol>
          ),
          li: ({ children, ...props }) => (
            <li className="pl-1" {...props}>
              {children}
            </li>
          ),
          blockquote: ({ children, ...props }) => (
            <blockquote
              className="border-l-4 border-border bg-muted/30 py-1 pl-4 italic text-muted-foreground"
              {...props}
            >
              {children}
            </blockquote>
          ),
          a: ({ children, href, ...props }) => (
            <a
              className="text-emphasis underline underline-offset-4"
              href={href}
              onClick={(event) => {
                event.preventDefault()
                if (href) void openExternalUrl(href)
              }}
              {...props}
            >
              {children}
            </a>
          ),
          hr: (props) => <hr className="border-border" {...props} />,
          pre: ({ children, ...props }) => (
            <pre className="overflow-x-auto rounded-lg bg-muted/60 p-4 font-mono text-sm leading-6" {...props}>
              {children}
            </pre>
          ),
          code: ({ children, className, ...props }) => {
            const isInline = !className
            if (isInline) {
              return (
                <code
                  className="rounded px-1.5 py-0.5 font-mono text-[0.9em]"
                  style={{ backgroundColor: "var(--markdown-inline-code-background, var(--muted))" }}
                  {...props}
                >
                  {children}
                </code>
              )
            }

            return (
              <code className={className} {...props}>
                {children}
              </code>
            )
          },
          table: ({ children, ...props }) => (
            <div className="my-2 overflow-x-auto rounded border border-border">
              <table className="w-full border-collapse text-xs" {...props}>{children}</table>
            </div>
          ),
          thead: ({ children, ...props }) => (
            <thead className="bg-muted" {...props}>{children}</thead>
          ),
          th: ({ children, ...props }) => (
            <th className="border border-border/80 bg-muted px-3 py-1.5 text-left font-semibold" {...props}>{children}</th>
          ),
          td: ({ children, ...props }) => (
            <td className="border border-border/60 px-3 py-1.5" {...props}>{children}</td>
          ),
        }}
      >
        {preserveSoftBreaks ? content.replace(/\n/g, "  \n") : content}
      </ReactMarkdown>
    </div>
  )
}
