import { cn } from "@/lib/utils"

export type StatusIndicatorVariant = "circle" | "blocks"

/** Cycled per status row so concurrent work is told apart at a glance. */
export const STATUS_INDICATOR_VARIANTS: readonly StatusIndicatorVariant[] = ["circle", "blocks"]

export function statusIndicatorVariantFor(index: number): StatusIndicatorVariant {
  return STATUS_INDICATOR_VARIANTS[index % STATUS_INDICATOR_VARIANTS.length]!
}

export function StatusIndicator({
  variant,
  className,
}: {
  variant: StatusIndicatorVariant
  className?: string
}) {
  if (variant === "blocks") {
    return (
      <svg
        viewBox="0 0 16 16"
        className={cn("status-blocks size-3.5", className)}
        aria-hidden="true"
        fill="currentColor"
      >
        {/* Ordered clockwise; the stagger in CSS follows this order. */}
        <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5" />
        <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5" />
        <rect x="9" y="9" width="5.5" height="5.5" rx="1.5" />
        <rect x="1.5" y="9" width="5.5" height="5.5" rx="1.5" />
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("status-circle size-3.5", className)}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="8" cy="8" r="6" className="opacity-25" />
      <path d="M14 8a6 6 0 0 0-6-6" />
    </svg>
  )
}
