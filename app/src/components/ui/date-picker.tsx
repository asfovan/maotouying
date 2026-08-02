import { useState } from "react"
import { format } from "date-fns"
import { zhCN } from "date-fns/locale"
import { CalendarDays } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

function DatePicker({
  value,
  onValueChange,
  placeholder = "选择日期",
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: {
  value?: Date
  onValueChange: (value: Date | undefined) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  "aria-label"?: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger
        disabled={disabled}
        render={(
          <Button
            type="button"
            variant="outline"
            data-empty={!value}
            className={cn(
              "h-9 w-full justify-start border-input bg-white px-2.5 text-left text-xs font-normal shadow-none data-[empty=true]:text-muted-foreground dark:bg-card",
              className,
            )}
            aria-label={ariaLabel}
          />
        )}
      >
        <CalendarDays className="size-3.5" aria-hidden="true" />
        {value ? format(value, "yyyy年M月d日", { locale: zhCN }) : <span className="text-[11px]">{placeholder}</span>}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-0 duration-0 data-open:animate-none data-closed:animate-none"
        initialFocus={false}
        finalFocus={false}
      >
        <Calendar
          mode="single"
          selected={value}
          locale={zhCN}
          onSelect={(nextValue) => {
            onValueChange(nextValue)
            if (nextValue) setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export { DatePicker }
