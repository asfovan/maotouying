import { Zap } from "lucide-react"
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@/components/ui/marker"
import type { MessageModelMeta } from "@/stores/chat-store"
import { getProvider } from "@/lib/zhenguo-models"

export function getMessageModelDisplayName(modelMeta: MessageModelMeta): string {
  const provider = getProvider(modelMeta.providerId)
  const providerLabel = modelMeta.providerId === "openai" || modelMeta.providerId === "anthropic"
    ? "榛果API"
    : provider.label
  const modelLabel = provider.models.find((model) => model.id === modelMeta.modelId)?.label
    ?? modelMeta.modelId
  const effortLabel = modelMeta.effortLevel ? ` · ${modelMeta.effortLevel}` : ""

  return `${providerLabel} / ${modelLabel}${effortLabel}`
}

export function ChatModelMarker({ modelMeta }: { modelMeta?: MessageModelMeta }) {
  if (!modelMeta) {
    return null
  }

  return (
    <Marker className="w-fit gap-1.5 text-xs text-muted-foreground/80">
      <MarkerIcon className="size-3.5">
        <Zap className="size-3.5" />
      </MarkerIcon>
      <MarkerContent>{getMessageModelDisplayName(modelMeta)}</MarkerContent>
    </Marker>
  )
}
