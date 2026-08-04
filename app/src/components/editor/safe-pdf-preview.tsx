import { lazy, Suspense, type ReactNode } from "react"
import { ensurePdfJsCompatibility } from "@/lib/pdf-js-compat"
import { PdfLoadingState } from "./pdf-preview-states"

const PdfCanvasPreview = lazy(async () => {
  ensurePdfJsCompatibility()
  const module = await import("./pdf-canvas-preview")
  return { default: module.PdfCanvasPreview }
})

export interface SafePdfPreviewProps {
  filePath: string
  fileName: string
  title: string
  version?: number
  className?: string
  flatWorkspaceSurface?: boolean
  workspaceHeader?: {
    action?: ReactNode
    status?: ReactNode
    surfaceClassName?: string
    statusVariant?: "default" | "warning" | "error"
  }
}

export function SafePdfPreview(props: SafePdfPreviewProps) {
  return (
    <Suspense fallback={<PdfLoadingState className={props.className} />}>
      <PdfCanvasPreview {...props} />
    </Suspense>
  )
}
