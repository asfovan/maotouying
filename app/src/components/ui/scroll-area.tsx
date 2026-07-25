"use client"

import type { Ref } from "react"
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area"

import { cn } from "@/lib/utils"

type ScrollAreaProps = ScrollAreaPrimitive.Root.Props & {
  fadeEdges?: boolean
  hideScrollbar?: boolean
  viewportClassName?: string
  viewportRef?: Ref<HTMLDivElement>
}

function ScrollArea({
  className,
  children,
  fadeEdges = false,
  hideScrollbar = false,
  overflowEdgeThreshold,
  viewportClassName,
  viewportRef,
  ...props
}: ScrollAreaProps) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative", className)}
      overflowEdgeThreshold={overflowEdgeThreshold ?? (fadeEdges ? 1 : undefined)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        ref={viewportRef}
        data-slot="scroll-area-viewport"
        className={cn(
          "size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1",
          hideScrollbar && "overscroll-y-none",
          viewportClassName,
        )}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      {hideScrollbar ? null : (
        <>
          <ScrollBar />
          <ScrollAreaPrimitive.Corner />
        </>
      )}
      {fadeEdges ? (
        <>
          <div aria-hidden="true" data-slot="scroll-area-fade-start" />
          <div aria-hidden="true" data-slot="scroll-area-fade-end" />
        </>
      ) : null}
    </ScrollAreaPrimitive.Root>
  )
}

function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: ScrollAreaPrimitive.Scrollbar.Props) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "group/scrollbar z-20 flex touch-none p-px transition-colors select-none data-horizontal:h-1.5 data-horizontal:flex-col data-vertical:h-full data-vertical:w-1.5",
        className
      )}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-[var(--scrollbar-thumb)] transition-colors group-data-hovering/scrollbar:bg-[var(--scrollbar-thumb-hover)]"
      />
    </ScrollAreaPrimitive.Scrollbar>
  )
}

export { ScrollArea, ScrollBar }
