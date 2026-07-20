"use client"

import {
  AlertTriangle,
  CheckCircle2,
  Info,
  LoaderCircle,
  OctagonX,
} from "lucide-react"
import { Toaster as Sonner, type ToasterProps } from "sonner"

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="system"
      position="top-right"
      closeButton
      icons={{
        success: <CheckCircle2 className="size-4" />,
        info: <Info className="size-4" />,
        warning: <AlertTriangle className="size-4" />,
        error: <OctagonX className="size-4" />,
        loading: <LoaderCircle className="size-4 animate-spin" />,
      }}
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          title: "whitespace-pre-wrap break-words",
          description: "whitespace-pre-line break-words",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
