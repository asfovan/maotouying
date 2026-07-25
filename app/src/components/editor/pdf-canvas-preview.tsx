import { useEffect, useMemo, useRef, useState } from "react"
import { ZoomIn, ZoomOut } from "lucide-react"
import { Document, Page, pdfjs } from "react-pdf"
import "react-pdf/dist/Page/AnnotationLayer.css"
import "react-pdf/dist/Page/TextLayer.css"
import { getPdfFileInfo, readPdfFileBytes, readPdfFileRange } from "@/commands/fs"
import { PdfLoadingState, PdfSystemFallback } from "@/components/editor/pdf-preview-states"
import { WorkspaceFilePreviewHeader } from "@/components/editor/workspace-file-preview-header"
import { Button } from "@/components/ui/button"
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel"
import { Input } from "@/components/ui/input"
import {
  buildPdfCarouselWindow,
  resolvePdfPageInput,
} from "@/lib/pdf-page-navigation"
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
  flatWorkspaceSurface = false,
  workspaceHeader,
}: SafePdfPreviewProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [numPages, setNumPages] = useState(0)
  const [pageNumber, setPageNumber] = useState(1)
  const [pageInput, setPageInput] = useState("1")
  const [zoom, setZoom] = useState(1)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [carouselApi, setCarouselApi] = useState<CarouselApi>()
  const [pdfPayload, setPdfPayload] = useState<{
    sourceKey: string
    source: PdfSource
  } | null>(null)
  const sourceKey = `${filePath}:${version ?? 0}:${retryKey}`
  const documentSource = useMemo(
    () => (pdfPayload?.sourceKey === sourceKey ? pdfPayload.source : null),
    [pdfPayload, sourceKey],
  )
  const carouselWindow = useMemo(
    () => buildPdfCarouselWindow(pageNumber, numPages),
    [numPages, pageNumber],
  )
  const carouselPagesKey = carouselWindow.pages.join(":")
  const carouselOptions = useMemo(
    () => ({
      align: "start" as const,
      startIndex: carouselWindow.selectedIndex,
      watchDrag: zoom <= 1,
    }),
    [carouselWindow.selectedIndex, zoom],
  )

  useEffect(() => {
    let cancelled = false
    setNumPages(0)
    setPageNumber(1)
    setZoom(1)
    setLoadError(null)
    setPdfPayload(null)
    setCarouselApi(undefined)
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
    setPageInput(String(pageNumber))
  }, [pageNumber])

  useEffect(() => {
    if (!carouselApi || carouselWindow.pages.length === 0) {
      return
    }

    carouselApi.reInit(carouselOptions)
    carouselApi.scrollTo(carouselWindow.selectedIndex, true)
  }, [carouselApi, carouselOptions, carouselPagesKey, carouselWindow.pages.length, carouselWindow.selectedIndex])

  useEffect(() => {
    if (!carouselApi) {
      return
    }

    const handleCarouselSettle = () => {
      const selectedPage = carouselWindow.pages[carouselApi.selectedScrollSnap()]
      if (selectedPage && selectedPage !== pageNumber) {
        setPageNumber(selectedPage)
      }
    }

    carouselApi.on("settle", handleCarouselSettle)
    return () => {
      carouselApi.off("settle", handleCarouselSettle)
    }
  }, [carouselApi, carouselPagesKey, carouselWindow.pages, pageNumber])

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

  if (loadError && !workspaceHeader) {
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

  const fittedWidth = Math.max(280, containerWidth - 112)
  const pageWidth = Math.round(fittedWidth * zoom)
  const compactToolbar = Boolean(workspaceHeader)

  function commitPageInput() {
    const nextPage = resolvePdfPageInput(pageInput, pageNumber, numPages)
    setPageNumber(nextPage)
    setPageInput(String(nextPage))
  }

  const toolbar = (
    <div
      role="toolbar"
      aria-label="PDF 页码与缩放"
      className={cn("flex items-center gap-1", compactToolbar && "text-muted-foreground")}
    >
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={numPages || undefined}
        step={1}
        value={pageInput}
        disabled={numPages === 0}
        aria-label={numPages > 0 ? `跳转至指定页，共 ${numPages} 页` : "PDF 页码载入中"}
        className={cn(
          "w-10 px-1 text-center text-xs tabular-nums md:text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          compactToolbar ? "h-6 rounded-md" : "h-7",
        )}
        onChange={(event) => setPageInput(event.target.value)}
        onClick={(event) => event.currentTarget.select()}
        onBlur={commitPageInput}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commitPageInput()
            event.currentTarget.select()
          } else if (event.key === "Escape") {
            setPageInput(String(pageNumber))
            event.currentTarget.blur()
          }
        }}
      />
      <span className="min-w-9 text-xs tabular-nums text-muted-foreground">
        / {numPages > 0 ? numPages : "…"}
      </span>
      <Button
        type="button"
        variant="outline"
        size={compactToolbar ? "icon-xs" : "icon-sm"}
        aria-label="缩小"
        disabled={zoom <= 0.6}
        onClick={() => setZoom((current) => Math.max(0.6, current - 0.2))}
      >
        <ZoomOut />
      </Button>
      <span className="min-w-9 text-center text-xs tabular-nums text-muted-foreground">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        type="button"
        variant="outline"
        size={compactToolbar ? "icon-xs" : "icon-sm"}
        aria-label="放大"
        disabled={zoom >= 2.4}
        onClick={() => setZoom((current) => Math.min(2.4, current + 0.2))}
      >
        <ZoomIn />
      </Button>
    </div>
  )

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden",
        flatWorkspaceSurface ? "bg-[#FAF9F5]" : "bg-muted/20",
        className,
      )}
    >
      {workspaceHeader
        ? (
            <WorkspaceFilePreviewHeader
              fileName={fileName}
              controls={loadError ? undefined : toolbar}
              {...workspaceHeader}
            />
          )
        : (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-background px-3 py-2">
              <div className="min-w-0 truncate text-xs font-medium" title={title}>{fileName}</div>
              {toolbar}
            </div>
          )}
      {loadError ? (
        <PdfSystemFallback
          filePath={filePath}
          fileName={fileName}
          errorDetail={loadError}
          className="min-h-0 flex-1"
          onRetry={() => {
            setLoadError(null)
            setRetryKey((current) => current + 1)
          }}
        />
      ) : (
      <div ref={viewportRef} className="relative min-h-0 flex-1 overflow-hidden">
        {documentSource ? (
          <Document
            key={sourceKey}
            file={documentSource}
            options={pdfDocumentOptions}
            className="h-full"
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
            {numPages > 0 ? (
              <Carousel
                opts={carouselOptions}
                setApi={setCarouselApi}
                aria-label={`${fileName} PDF 页面`}
                className="h-full [&_[data-slot=carousel-content]]:h-full [&_[data-slot=carousel-content]>div]:h-full"
              >
                <CarouselContent className="ml-0 h-full">
                  {carouselWindow.pages.map((pdfPage) => (
                    <CarouselItem
                      key={pdfPage}
                      aria-label={`第 ${pdfPage} 页，共 ${numPages} 页`}
                      className="h-full pl-0"
                    >
                      <div className="h-full overflow-auto px-14 py-6">
                        <Page
                          pageNumber={pdfPage}
                          width={pageWidth}
                          className="mx-auto overflow-hidden rounded-sm shadow-lg"
                          loading={<PdfLoadingState />}
                          onRenderError={(error) => setLoadError(`渲染 PDF 页面失败：${formatPdfError(error)}`)}
                          renderAnnotationLayer
                          renderTextLayer
                        />
                      </div>
                    </CarouselItem>
                  ))}
                </CarouselContent>
                {numPages > 1 ? (
                  <>
                    <CarouselPrevious
                      aria-label="上一页"
                      tooltip="上一页"
                      className="left-3 z-10 border border-border bg-background/90 shadow-sm backdrop-blur-sm hover:bg-background disabled:opacity-30"
                    />
                    <CarouselNext
                      aria-label="下一页"
                      tooltip="下一页"
                      className="right-3 z-10 border border-border bg-background/90 shadow-sm backdrop-blur-sm hover:bg-background disabled:opacity-30"
                    />
                  </>
                ) : null}
              </Carousel>
            ) : (
              <PdfLoadingState />
            )}
          </Document>
        ) : (
          <PdfLoadingState />
        )}
      </div>
      )}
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
