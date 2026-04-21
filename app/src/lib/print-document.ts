import { markdownToHtml } from "@/lib/draft-markdown-bridge"
import { getFileName } from "@/lib/path-utils"

const PRINT_IFRAME_ID = "zhenguo-print-frame"
const PRINT_INIT_TIMEOUT_MS = 5000
const PRINT_AFTERPRINT_FALLBACK_MS = 1000

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function plainTextToHtml(text: string): string {
  return `<pre>${escapeHtml(text)}</pre>`
}

function buildPrintDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      @page {
        margin: 15mm 20mm;
      }

      html,
      body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #111111;
      }

      body {
        font-family: "Noto Serif SC", "Songti SC", "STSong", serif;
        font-size: 12pt;
        line-height: 1.8;
      }

      main {
        box-sizing: border-box;
        width: 100%;
        margin: 0 auto;
      }

      h1,
      h2,
      h3,
      h4,
      h5,
      h6 {
        break-after: avoid-page;
        margin: 0 0 10pt;
        font-weight: 700;
        line-height: 1.4;
      }

      h1 {
        font-size: 18pt;
      }

      h2 {
        font-size: 15pt;
      }

      h3 {
        font-size: 13pt;
      }

      p,
      ul,
      ol,
      blockquote,
      pre,
      table {
        margin: 0 0 8pt;
      }

      ul,
      ol {
        padding-left: 2em;
      }

      blockquote {
        padding-left: 1em;
        border-left: 2px solid #999999;
        color: #444444;
      }

      table {
        width: 100%;
        border-collapse: collapse;
        page-break-inside: avoid;
      }

      th,
      td {
        border: 1px solid #888888;
        padding: 4pt 6pt;
        vertical-align: top;
      }

      pre,
      code {
        font-family: "Cascadia Code", "Fira Code", "JetBrains Mono", monospace;
      }

      pre {
        white-space: pre-wrap;
        word-break: break-word;
      }

      img {
        max-width: 100%;
      }
    </style>
  </head>
  <body>
    <main>${bodyHtml}</main>
  </body>
</html>`
}

export async function printDocumentContent(filePath: string, content: string): Promise<void> {
  const bodyHtml = /\.md$/i.test(filePath)
    ? await markdownToHtml(content)
    : plainTextToHtml(content)
  const iframe = document.createElement("iframe")
  const previousIframe = document.getElementById(PRINT_IFRAME_ID)
  previousIframe?.remove()

  iframe.id = PRINT_IFRAME_ID
  iframe.setAttribute("aria-hidden", "true")
  iframe.style.position = "fixed"
  iframe.style.right = "0"
  iframe.style.bottom = "0"
  iframe.style.width = "0"
  iframe.style.height = "0"
  iframe.style.border = "0"
  iframe.style.opacity = "0"

  const srcdoc = buildPrintDocument(getFileName(filePath), bodyHtml)

  await new Promise<void>((resolve, reject) => {
    let settled = false
    let printStarted = false
    let readinessTimer: number | null = null
    let timeoutTimer: number | null = null

    function cleanup() {
      if (readinessTimer !== null) {
        window.clearInterval(readinessTimer)
      }
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer)
      }
      window.setTimeout(() => iframe.remove(), 0)
    }

    function finish(next: () => void) {
      if (settled) return
      settled = true
      cleanup()
      next()
    }

    function tryPrint() {
      if (printStarted || settled) return

      const printWindow = iframe.contentWindow
      const printDocument = printWindow?.document
      if (!printWindow || !printDocument || printDocument.readyState !== "complete") {
        return
      }

      printStarted = true

      const handleAfterPrint = () => {
        printWindow.removeEventListener("afterprint", handleAfterPrint)
        finish(() => resolve())
      }

      printWindow.addEventListener("afterprint", handleAfterPrint)

      window.setTimeout(() => {
        try {
          printWindow.focus()
          printWindow.print()
          window.setTimeout(handleAfterPrint, PRINT_AFTERPRINT_FALLBACK_MS)
        } catch (error) {
          printWindow.removeEventListener("afterprint", handleAfterPrint)
          finish(() =>
            reject(error instanceof Error ? error : new Error(String(error))),
          )
        }
      }, 50)
    }

    readinessTimer = window.setInterval(tryPrint, 100)
    timeoutTimer = window.setTimeout(() => {
      finish(() => reject(new Error("打印页面初始化超时")))
    }, PRINT_INIT_TIMEOUT_MS)

    iframe.addEventListener("load", tryPrint, { once: true })
    document.body.appendChild(iframe)
    iframe.srcdoc = srcdoc
  })
}
