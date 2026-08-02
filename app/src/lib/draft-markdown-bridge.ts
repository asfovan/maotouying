import { marked } from "marked"
import TurndownService from "turndown"
import { expandPkulawVerificationForStaticHtml } from "@/lib/pkulaw-verification"

const turndown = new TurndownService({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
})

turndown.addRule("table", {
  filter: ["table"],
  replacement(_content, node) {
    const rows = Array.from((node as HTMLElement).querySelectorAll("tr"))
    if (!rows.length) return _content
    const lines = rows.map((row, rowIndex) => {
      const cells = Array.from(row.querySelectorAll("th, td")).map(
        (cell) => (cell as HTMLElement).innerText?.replace(/\|/g, "\\|").trim() ?? "",
      )
      const line = `| ${cells.join(" | ")} |`
      if (rowIndex === 0) return `${line}\n| ${cells.map(() => "---").join(" | ")} |`
      return line
    })
    return `\n\n${lines.join("\n")}\n\n`
  },
})

export async function markdownToHtml(markdown: string): Promise<string> {
  return (await marked.parse(
    expandPkulawVerificationForStaticHtml(markdown),
    { async: false },
  )) as string
}

export function htmlToMarkdown(html: string): string {
  return turndown.turndown(html)
}
