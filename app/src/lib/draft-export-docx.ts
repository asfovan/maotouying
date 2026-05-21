import {
  Document, Packer, Paragraph, TextRun,
  HeadingLevel, Table, TableRow, TableCell,
  WidthType, AlignmentType, UnderlineType,
} from "docx"
import { writeFileBytes } from "@/commands/fs"
import { joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"

// ── Helpers ───────────────────────────────────────────────────────────────────

function headingLevel(tag: string): (typeof HeadingLevel)[keyof typeof HeadingLevel] | null {
  const map: Record<string, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    H1: HeadingLevel.HEADING_1, H2: HeadingLevel.HEADING_2, H3: HeadingLevel.HEADING_3,
    H4: HeadingLevel.HEADING_4, H5: HeadingLevel.HEADING_5, H6: HeadingLevel.HEADING_6,
  }
  return map[tag] ?? null
}

function alignment(el: HTMLElement): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const a = el.style.textAlign || el.getAttribute("align")
  if (a === "center") return AlignmentType.CENTER
  if (a === "right") return AlignmentType.RIGHT
  if (a === "justify") return AlignmentType.JUSTIFIED
  return undefined
}

function textRuns(
  node: Node,
  bold = false, italic = false, underline = false, strike = false,
): TextRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? ""
    if (!text) return []
    return [new TextRun({
      text, bold, italics: italic, strike,
      underline: underline ? { type: UnderlineType.SINGLE } : undefined,
    })]
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return []
  const el = node as HTMLElement
  const tag = el.tagName
  if (tag === "BR") return [new TextRun({ break: 1 })]
  const runs: TextRun[] = []
  for (const child of Array.from(el.childNodes)) {
    runs.push(...textRuns(
      child,
      bold || tag === "STRONG" || tag === "B",
      italic || tag === "EM" || tag === "I",
      underline || tag === "U",
      strike || tag === "S" || tag === "DEL" || tag === "STRIKE",
    ))
  }
  return runs
}

function convertTable(tableEl: HTMLElement): Table {
  const rows = Array.from(tableEl.querySelectorAll("tr")).map((rowEl, ri) => {
    const cells = Array.from(rowEl.querySelectorAll("th, td")).map((cellEl) =>
      new TableCell({
        children: [new Paragraph({ children: textRuns(cellEl as HTMLElement) || [new TextRun("")] })],
        shading: ri === 0 ? { fill: "E7E6E6" } : undefined,
      }),
    )
    return new TableRow({ children: cells })
  })
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } })
}

function convertNode(el: HTMLElement): (Paragraph | Table)[] {
  const tag = el.tagName
  const hl = headingLevel(tag)
  if (hl) return [new Paragraph({ heading: hl, children: textRuns(el), alignment: alignment(el) })]
  if (tag === "P") return [new Paragraph({ children: textRuns(el), alignment: alignment(el) })]
  if (tag === "BLOCKQUOTE") return [new Paragraph({ children: textRuns(el), indent: { left: 720 } })]
  if (tag === "TABLE") return [convertTable(el)]
  if (tag === "UL" || tag === "OL") {
    return Array.from(el.querySelectorAll(":scope > li")).map(
      (li) => new Paragraph({
        children: textRuns(li as HTMLElement),
        bullet: tag === "UL" ? { level: 0 } : undefined,
        numbering: tag === "OL" ? { reference: "default-numbering", level: 0 } : undefined,
      }),
    )
  }
  return Array.from(el.children).flatMap((c) => convertNode(c as HTMLElement))
}

function htmlToDocxChildren(html: string): (Paragraph | Table)[] {
  const div = document.createElement("div")
  div.innerHTML = html
  const children = Array.from(div.children).flatMap((c) => convertNode(c as HTMLElement))
  return children.length ? children : [new Paragraph({ children: [] })]
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function htmlToDocxBytes(html: string): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: htmlToDocxChildren(html) }] })
  const blob = await Packer.toBlob(doc)
  return new Uint8Array(await blob.arrayBuffer())
}

export function docxBytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

export async function exportToDocx(html: string, sourcePath: string, stem: string): Promise<string> {
  const bytes = await htmlToDocxBytes(html)
  const base64 = docxBytesToBase64(bytes)

  const currentCase = useAppStore.getState().currentCase
  const exportsDir = currentCase
    ? `${currentCase.path}/exports`
    : sourcePath.replace(/\/[^/]+$/, "")
  const outputPath = joinPath(exportsDir, `${stem}.docx`)
  await writeFileBytes(outputPath, base64)
  return outputPath
}
