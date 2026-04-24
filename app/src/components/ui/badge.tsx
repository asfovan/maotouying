import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex w-fit items-center justify-center gap-1 rounded-full border border-transparent font-medium whitespace-nowrap transition-colors",
  {
    variants: {
      variant: {
        primary: "bg-primary/10 text-primary",
        muted: "bg-muted text-muted-foreground",
        success:
          "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
        warning:
          "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
        pending:
          "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300",
        destructive:
          "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300",
        neutral: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
        contrast: "bg-background/10 text-background/80",
      },
      size: {
        xs: "px-1.5 py-0.5 text-[10px] leading-none",
        sm: "px-2 py-0.5 text-xs leading-4",
        md: "px-2.5 py-1 text-xs leading-4",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "sm",
    },
  },
)

function Badge({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
