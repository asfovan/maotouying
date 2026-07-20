import * as React from "react"
import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import { cn } from "@/lib/utils"

function SwitchThumb({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Thumb>) {
  return (
    <SwitchPrimitive.Thumb
      data-slot="switch-thumb"
      className={cn(
        "pointer-events-none flex size-4 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm transition-transform data-checked:translate-x-4",
        className,
      )}
      {...props}
    />
  )
}

const Switch = React.forwardRef<
  HTMLElement,
  React.ComponentProps<typeof SwitchPrimitive.Root>
>(({ className, children, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    data-slot="switch"
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-[#e7e4db] p-0.5 transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-checked:bg-[#2d4739]",
      className,
    )}
    {...props}
  >
    {children ?? (
      <SwitchThumb />
    )}
  </SwitchPrimitive.Root>
))
Switch.displayName = "Switch"

export { Switch, SwitchThumb }
