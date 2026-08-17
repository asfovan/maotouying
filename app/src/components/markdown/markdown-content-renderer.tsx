import { useMemo } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly"
import remarkGfm from "remark-gfm"
import { ChatFileRef } from "@/components/chat/blocks/chat-file-ref"
import { useCaseFileLinker } from "@/components/markdown/case-file-link-context"
import { PkulawVerificationCard } from "@/components/markdown/pkulaw-verification-card"
import { openExternalUrl } from "@/lib/open-external-url"
import { splitPkulawVerificationMarkdown } from "@/lib/pkulaw-verification"
import { convertHtmlTablesToMarkdown } from "@/lib/html-table-to-markdown"
import { cn } from "@/lib/utils"

interface MarkdownContentRendererProps {
  content: string
  preserveSoftBreaks?: boolean
  className?: string
}

/**
 * 行内代码：在聊天正文里，指向案件内真实文档的路径渲染成可点击芯片，其余照旧。
 *
 * 单独抽成组件是因为 markdownComponents 的每个条目都由 React 当组件渲染，
 * 所以这里可以合法用 hook；而把 markdownComponents 改成依赖 store 的 useMemo
 * 工厂会让每次 setFileTree 都换掉全部组件标识，导致流式输出时整棵子树重挂载。
 */
function MarkdownInlineCode({
  children,
  ...props
}: React.ComponentProps<"code">) {
  const linker = useCaseFileLinker()
  const raw = typeof children === "string" ? children : null
  const link = raw && linker ? linker.resolveInlineCode(raw) : null

  if (link && linker) {
    return (
      <ChatFileRef
        path={link.path}
        onOpen={() => linker.open(link.absolutePath)}
        className="align-middle"
      />
    )
  }

  return (
    <code
      className="break-all rounded px-1.5 py-0.5 font-mono text-[0.9em]"
      style={{ backgroundColor: "var(--markdown-inline-code-background, var(--muted))" }}
      {...props}
    >
      {children}
    </code>
  )
}

const markdownComponents: Components = {
  h1: ({ children, node: _node, ...props }) => (
    <h1 className="mt-6 border-b pb-2 text-3xl font-semibold tracking-tight first:mt-0" {...props}>
      {children}
    </h1>
  ),
  h2: ({ children, node: _node, ...props }) => (
    <h2 className="mt-6 border-b pb-2 text-2xl font-semibold tracking-tight first:mt-0" {...props}>
      {children}
    </h2>
  ),
  h3: ({ children, node: _node, ...props }) => (
    <h3 className="mt-5 text-xl font-semibold tracking-tight first:mt-0" {...props}>
      {children}
    </h3>
  ),
  h4: ({ children, node: _node, ...props }) => (
    <h4 className="mt-4 text-base font-semibold tracking-tight first:mt-0" {...props}>
      {children}
    </h4>
  ),
  h5: ({ children, node: _node, ...props }) => (
    <h5 className="mt-4 text-sm font-semibold tracking-tight first:mt-0" {...props}>
      {children}
    </h5>
  ),
  h6: ({ children, node: _node, ...props }) => (
    <h6 className="mt-4 text-sm font-semibold tracking-tight text-muted-foreground first:mt-0" {...props}>
      {children}
    </h6>
  ),
  p: ({ children, node: _node, ...props }) => (
    <p className="whitespace-pre-wrap break-words" {...props}>
      {children}
    </p>
  ),
  strong: ({ children, node: _node, ...props }) => (
    <strong className="font-semibold text-foreground" {...props}>
      {children}
    </strong>
  ),
  em: ({ children, node: _node, ...props }) => (
    <em className="italic" {...props}>
      {children}
    </em>
  ),
  del: ({ children, node: _node, ...props }) => (
    <del className="text-muted-foreground line-through" {...props}>
      {children}
    </del>
  ),
  input: ({ node: _node, ...props }) => (
    // GFM task lists render disabled checkboxes; keep them aligned with the text.
    <input className="mr-1.5 translate-y-[1px] accent-emphasis" {...props} />
  ),
  // remark-gfm puts `contains-task-list` / `task-list-item` on props.className,
  // so merge rather than let the spread replace the layout classes.
  ul: ({ children, className, node: _node, ...props }) => (
    <ul
      className={cn(
        "list-disc space-y-1 pl-6",
        className,
        className?.includes("contains-task-list") && "list-none pl-1",
      )}
      {...props}
    >
      {children}
    </ul>
  ),
  ol: ({ children, className, node: _node, ...props }) => (
    <ol className={cn("list-decimal space-y-1 pl-6", className)} {...props}>
      {children}
    </ol>
  ),
  li: ({ children, className, node: _node, ...props }) => (
    <li className={cn("pl-1", className)} {...props}>
      {children}
    </li>
  ),
  blockquote: ({ children, node: _node, ...props }) => (
    <blockquote
      className="border-l-4 border-border py-1 pl-4 italic text-muted-foreground"
      style={{
        backgroundColor: "var(--markdown-blockquote-background, color-mix(in srgb, var(--muted) 30%, transparent))",
      }}
      {...props}
    >
      {children}
    </blockquote>
  ),
  a: ({ children, href, node: _node, ...props }) => (
    <a
      className="break-all text-emphasis underline underline-offset-4"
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
  hr: ({ node: _node, ...props }) => <hr className="border-t border-border" {...props} />,
  pre: ({ children, node: _node, ...props }) => (
    <pre className="overflow-x-auto rounded-lg bg-muted/60 p-4 font-mono text-sm leading-6" {...props}>
      {children}
    </pre>
  ),
  code: ({ children, className, node: _node, ...props }) => {
    const isInline = !className
    if (isInline) {
      return <MarkdownInlineCode {...props}>{children}</MarkdownInlineCode>
    }

    return (
      <code className={className} {...props}>
        {children}
      </code>
    )
  },
  // The wrapper draws the outer frame; cells draw only the inner grid. Giving
  // both a full border doubles the outline, because border-collapse merges
  // neighbouring cells but cannot merge across the wrapper.
  table: ({ children, node: _node, ...props }) => (
    <div
      className="my-2 min-w-0 w-fit max-w-full overflow-hidden rounded-lg border"
      style={{
        backgroundColor: "var(--markdown-table-body-background, transparent)",
        borderColor: "var(--markdown-table-border, var(--border))",
      }}
    >
      {/* 外框用 w-fit 贴合窄表，避免两列表格右侧留下大片空白；max-w-full
          继续约束宽表。不加 table-fixed / w-full：那会让表格永远不超过容器宽度，
          外层的 overflow-x-auto 便永远不会触发，宽表被压成极窄超高的列。
          让表格按内容撑开、由包装器横向滚动。 */}
      <div className="max-w-full overflow-x-auto">
        <table className="border-collapse text-xs" {...props}>{children}</table>
      </div>
    </div>
  ),
  thead: ({ children, node: _node, ...props }) => (
    <thead
      style={{
        backgroundColor: "var(--markdown-table-header-background, var(--muted))",
      }}
      {...props}
    >
      {children}
    </thead>
  ),
  th: ({ children, node: _node, ...props }) => (
    <th
      className="break-words border-b border-r px-3 py-2 text-left font-semibold [overflow-wrap:anywhere] last:border-r-0"
      style={{ borderColor: "var(--markdown-table-border, var(--border))" }}
      {...props}
    >
      {children}
    </th>
  ),
  td: ({ children, node: _node, ...props }) => (
    <td
      className="break-words border-b border-r px-3 py-2 [overflow-wrap:anywhere] last:border-r-0"
      style={{ borderColor: "var(--markdown-table-border, var(--border))" }}
      {...props}
    >
      {children}
    </td>
  ),
  tbody: ({ children, node: _node, ...props }) => (
    <tbody className="[&>tr:last-child>td]:border-b-0" {...props}>
      {children}
    </tbody>
  ),
}

export function MarkdownContentRenderer({
  content,
  preserveSoftBreaks = false,
  className,
}: MarkdownContentRendererProps) {
  // 存量 OCR 缓存和整理稿可能仍含 raw HTML 表格。只转换传给渲染器的值，
  // 不触碰调用方状态，也不会因为打开文档而回写用户磁盘。
  const displayContent = useMemo(() => convertHtmlTablesToMarkdown(content), [content])
  const segments = useMemo(
    () => splitPkulawVerificationMarkdown(displayContent),
    [displayContent],
  )
  return (
    // 转换失败时必须保留原始 HTML；普通超长数字串和长 URL 也可能出现，
    // 所以根容器仍保留断词兜底。
    <div className={cn(
      "max-w-none [overflow-wrap:anywhere]",
      className ?? "space-y-4 text-sm leading-7 text-foreground",
    )}>
      {segments.map((segment, index) => segment.type === "verification" ? (
        <PkulawVerificationCard
          key={`verification-${index}`}
          verification={segment.verification!}
        />
      ) : (
        <ReactMarkdown
          key={`markdown-${index}`}
          remarkPlugins={[remarkGfm, remarkCjkFriendly]}
          components={markdownComponents}
        >
          {preserveSoftBreaks
            ? (segment.content ?? "").replace(/\n/g, "  \n")
            : segment.content}
        </ReactMarkdown>
      ))}
    </div>
  )
}
