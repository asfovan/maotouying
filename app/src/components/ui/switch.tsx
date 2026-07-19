import * as React from "react"
import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import { cn } from "@/lib/utils"

const Switch = React.forwardRef<
  HTMLElement,
  React.ComponentProps<typeof SwitchPrimitive.Root>
>(({ className, children, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    data-slot="switch"
    className={cn(
      "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-input p-0.5 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring data-[checked]:bg-control-pressed data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    {children ?? (
      <SwitchPrimitive.Thumb className="block h-4 w-4 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-4" />
    )}
  </SwitchPrimitive.Root>
))
Switch.displayName = "Switch"

export { Switch }
