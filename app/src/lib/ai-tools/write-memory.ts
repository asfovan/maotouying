import { getToolSpec } from "@/lib/ai-tools/definitions"
import type { AiToolDef } from "@/lib/ai-tools/registry"
import { getRequiredString } from "@/lib/ai-tools/shared/common"
import {
  assertMemoryToolScope,
  captureMemoryToolScope,
  memoryTargetForScope,
} from "@/lib/ai-tools/memory-scope"
import { notifyMemoryChanged } from "@/lib/memory-events"
import { invalidateMemoryCache } from "@/lib/memory-runtime"
import { writeMemory } from "@/lib/memory-store"
import { useAppStore } from "@/stores/app-store"
import type { MemoryScope } from "@/types/memory"

const spec = getToolSpec("write_memory")

export const writeMemoryTool: AiToolDef<Record<string, unknown>, string> = {
  name: "write_memory",
  description: spec.function.description,
  parameters: spec.function.parameters,
  permissions: [],
  toolsets: ["general_chat"],
  execute: async (args, ctx) => {
    const scopeValue = getRequiredString(args, "scope")
    if (scopeValue !== "global" && scopeValue !== "case") throw new Error("scope 必须是 global 或 case。")
    const content = args.content
    if (typeof content !== "string") throw new Error("工具参数缺失或无效：content")
    const baseRevision = getRequiredString(args, "base_revision")
    const summary = getRequiredString(args, "summary")
    const scope = scopeValue as MemoryScope
    const snapshot = captureMemoryToolScope(ctx)
    const target = memoryTargetForScope(scope, snapshot)
    const result = await writeMemory(target, content, baseRevision, () => {
      assertMemoryToolScope(snapshot)
    })
    assertMemoryToolScope(snapshot)
    invalidateMemoryCache(scope === "global"
      ? { scope, userId: snapshot.userId! }
      : { scope, casePath: snapshot.casePath })
    await notifyMemoryChanged(scope === "global"
      ? { scope, userId: snapshot.userId!, revision: result.document.revision }
      : { scope, casePath: snapshot.casePath, revision: result.document.revision })
    useAppStore.getState().bumpDataVersion()
    return JSON.stringify({
      status: "updated",
      scope,
      path: result.document.path,
      revision: result.document.revision,
      previousRevision: result.previousRevision,
      updatedAt: result.updatedAt,
      bytesWritten: result.bytesWritten,
      summary,
      notice: "记忆文件已直接更新，并已通过聊天卡片告知用户。记忆仅作背景，不是案件材料或证据。",
    }, null, 2)
  },
}
