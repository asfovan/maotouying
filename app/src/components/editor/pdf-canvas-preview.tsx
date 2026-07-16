import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react"
import { Document, Page, pdfjs } from "react-pdf"
import "react-pdf/dist/Page/AnnotationLayer.css"
import "react-pdf/dist/Page/TextLayer.css"
import { getPdfFileInfo, readPdfFileBytes, readPdfFileRange } from "@/commands/fs"
import { PdfLoadingState, PdfSystemFallback } from "@/components/editor/pdf-preview-states"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { SafePdfPreviewProps } from "./safe-pdf-preview"

const pdfAssetRoot = new URL("./pdfjs/", globalThis.document.baseURI).toString()
pdfjs.GlobalWorkerOptions.workerSrc = `${pdfAssetRoot}pdf.worker.min.mjs`
const pdfDocumentOptions = {
  cMapUrl: `${pdfAssetRoot}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${pdfAssetRoot}standard_fonts/`,
  wasmUrl: `${pdfAssetRoot}wasm/`,
  useSystemFonts: true,
  disableAutoFetch: true,
  disableStream: true,
  rangeChunkSize: 256 * 1024,
}
const PDF_DIRECT_LOAD_MAX_BYTES = 32 * 1024 * 1024

class TauriPdfRangeTransport extends pdfjs.PDFDataRangeTransport {
  private aborted = false

  constructor(
    private readonly filePath: string,
    length: number,
    private readonly onError: (error: unknown) => void,
  ) {
    super(length, null)
  }

  override requestDataRange(begin: number, end: number) {
    if (this.aborted) {
      return
    }

    void readPdfFileRange(this.filePath, begin, end - begin)
      .then((bytes) => {
        if (this.aborted) {
          return
        }
        if (bytes.byteLength !== end - begin) {
          throw new Error(`PDF 范围读取长度不匹配：请求 ${end - begin}，实际 ${bytes.byteLength}`)
        }
        this.onDataRange(begin, bytes)
      })
      .catch((error) => {
        if (!this.aborted) {
          this.onError(error)
        }
      })
  }

  override abort() {
    this.aborted = true
  }
}

type PdfSource =
  | { data: Uint8Array }
  | { range: TauriPdfRangeTransport }

export function PdfCanvasPreview({
  filePath,
  fileName,
  title,
  version,
  className,
}: SafePdfPreviewProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [numPages, setNumPages] = useState(0)
  const [pageNumber, setPageNumber] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [pdfPayload, setPdfPayload] = useState<{
    sourceKey: string
    source: PdfSource
  } | null>(null)
  const sourceKey = `${filePath}:${version ?? 0}:${retryKey}`
  const documentSource = useMemo(
    () => (pdfPayload?.sourceKey === sourceKey ? pdfPayload.source : null),
    [pdfPayload, sourceKey],
  )

  useEffect(() => {
    let cancelled = false
    setNumPages(0)
    setPageNumber(1)
    setZoom(1)
    setLoadError(null)
    setPdfPayload(null)
    let rangeTransport: TauriPdfRangeTransport | null = null
    void getPdfFileInfo(filePath)
      .then(async ({ sizeBytes }) => {
        if (sizeBytes <= PDF_DIRECT_LOAD_MAX_BYTES) {
          return { data: await readPdfFileBytes(filePath) } satisfies PdfSource
        }

        rangeTransport = new TauriPdfRangeTransport(filePath, sizeBytes, (error) => {
          if (!cancelled) {
            setLoadError(`按需读取 PDF 失败：${formatPdfError(error)}`)
          }
        })
        return { range: rangeTransport } satisfies PdfSource
      })
      .then((source) => {
        if (!cancelled) {
          setPdfPayload({ sourceKey, source })
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(`读取 PDF 失败：${formatPdfError(error)}`)
        }
      })
    return () => {
      cancelled = true
      rangeTransport?.abort()
    }
  }, [filePath, version, retryKey, sourceKey])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }

    const updateWidth = () => setContainerWidth(viewport.clientWidth)
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [documentSource])

  if (loadError) {
    return (
      <PdfSystemFallback
        filePath={filePath}
        fileName={fileName}
        errorDetail={loadError}
        className={className}
        onRetry={() => {
          setLoadError(null)
          setRetryKey((current) => current + 1)
        }}
      />
    )
  }

  const fittedWidth = Math.max(280, containerWidth - 48)
  const pageWidth = Math.round(fittedWidth * zoom)

  return (
    <div className={cn("flex h-full min-h-0 flex-col overflow-hidden bg-muted/20", className)}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-background px-3 py-2">
        <div className="min-w-0 truncate text-xs font-medium" title={title}>{fileName}</div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="上一页"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft />
          </Button>
          <span className="min-w-20 text-center text-xs tabular-nums text-muted-foreground">
            {numPages > 0 ? `${pageNumber} / ${numPages}` : "载入中"}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="下一页"
            disabled={numPages === 0 || pageNumber >= numPages}
            onClick={() => setPageNumber((current) => Math.min(numPages, current + 1))}
          >
            <ChevronRight />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="缩小"
            disabled={zoom <= 0.6}
            onClick={() => setZoom((current) => Math.max(0.6, current - 0.2))}
          >
            <ZoomOut />
          </Button>
          <span className="min-w-11 text-center text-xs tabular-nums text-muted-foreground">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="放大"
            disabled={zoom >= 2.4}
            onClick={() => setZoom((current) => Math.min(2.4, current + 0.2))}
          >
            <ZoomIn />
          </Button>
        </div>
      </div>
      <div ref={viewportRef} className="min-h-0 flex-1 overflow-auto p-6">
        {documentSource ? (
          <Document
            key={sourceKey}
            file={documentSource}
            options={pdfDocumentOptions}
            loading={<PdfLoadingState />}
            error={null}
            noData={null}
            onLoadSuccess={(document) => {
              setNumPages(document.numPages)
              setPageNumber((current) => Math.min(Math.max(1, current), document.numPages))
            }}
            onLoadError={(error) => setLoadError(`解析 PDF 失败：${formatPdfError(error)}`)}
            onSourceError={(error) => setLoadError(`载入 PDF 数据失败：${formatPdfError(error)}`)}
          >
            <Page
              pageNumber={pageNumber}
              width={pageWidth}
              className="mx-auto overflow-hidden rounded-sm shadow-lg"
              loading={<PdfLoadingState />}
              onRenderError={(error) => setLoadError(`渲染 PDF 页面失败：${formatPdfError(error)}`)}
              renderAnnotationLayer
              renderTextLayer
            />
          </Document>
        ) : (
          <PdfLoadingState />
        )}
      </div>
    </div>
  )
}

function formatPdfError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  if (typeof error === "string" && error.trim()) {
    return error
  }
  try {
    const serialized = JSON.stringify(error)
    return serialized && serialized !== "{}" ? serialized : "未知错误"
  } catch {
    return String(error) || "未知错误"
  }
}
