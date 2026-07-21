import { CircleAlert, Files, Layers3, ScanText, Search } from "lucide-react"
import { formatFolderSkillBytes } from "@/hooks/use-run-skill"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"

export function FolderSkillPlanSummary({
  plan,
}: {
  plan: FolderSkillExecutionPlan
}) {
  const workload = plan.workload
  const retrieval = plan.strategy === "retrieval"
  const StrategyIcon = retrieval ? Search : Files
  const unsupportedFiles = workload.files.filter((file) => !file.supported)
  const imageOcrFiles = workload.files.filter((file) =>
    file.supported && ["jpg", "jpeg", "png"].includes(file.extension)
  )

  return (
    <div className="space-y-3 text-sm">
      <section className="rounded-xl border bg-muted/35 p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-background p-2 text-primary shadow-sm ring-1 ring-border">
            <StrategyIcon className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium text-foreground">{retrieval ? "检索精读" : "全面分批"}</h3>
              <span className="rounded-full border bg-background px-2 py-0.5 text-xs text-muted-foreground">
                预计 {plan.estimatedBatchCount} 批
              </span>
            </div>
            <p className="mt-1 leading-5 text-muted-foreground">{plan.strategyReason}</p>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-2 min-[480px]:grid-cols-4">
          {[
            ["文件总数", workload.totalFiles.toLocaleString()],
            ["支持处理", workload.supportedFiles.toLocaleString()],
            ["材料大小", formatFolderSkillBytes(workload.totalBytes)],
            ["PDF 页数", workload.pdfTotalPages.toLocaleString()],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border bg-background px-3 py-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-medium tabular-nums text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid gap-3 min-[520px]:grid-cols-2">
        <section className="rounded-xl border bg-background p-3">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <Layers3 className="size-4 text-muted-foreground" aria-hidden="true" />
            <h3>处理安排</h3>
          </div>
          <p className="mt-2 leading-5 text-muted-foreground">
            {retrieval
              ? `每批最多处理 ${plan.batchSize} 个文件；系统会先检索，再自动精读计划命中的相关材料。`
              : `每批最多处理 ${plan.batchSize} 个文件；本次会自动连续处理全部 ${workload.supportedFiles} 个支持文件，而不是总共只处理 ${plan.batchSize} 个。`}
          </p>
        </section>

        <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <div className="flex items-center gap-2 font-medium">
            <CircleAlert className="size-4 text-amber-700" aria-hidden="true" />
            <h3>需要确认的原因</h3>
          </div>
          <ul className="mt-2 space-y-1 pl-4 text-xs leading-5 text-amber-900 marker:text-amber-600">
            {plan.confirmationReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
      </div>

      {imageOcrFiles.length > 0 ? (
        <section className="flex items-start gap-2 rounded-xl border bg-background p-3">
          <ScanText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <h3 className="font-medium text-foreground">图片 OCR（{imageOcrFiles.length}）</h3>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              JPG、JPEG、PNG 会优先复用正文缓存，未命中时执行 OCR；OCR 失败会计入“失败”，不会按“不支持”跳过。
            </p>
          </div>
        </section>
      ) : null}

      {unsupportedFiles.length > 0 ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <div className="flex items-start gap-2">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <h3 className="font-medium">暂不支持的文件（{unsupportedFiles.length}）</h3>
              <p className="mt-1 text-xs leading-5 text-amber-900">
                当前文件夹技能无法从以下格式提取正文，运行时会跳过。可先转换为 PDF、DOCX、XLSX、PPTX、TXT 等支持格式。
              </p>
            </div>
          </div>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-amber-200/80 bg-white/65 p-2 text-xs">
            {unsupportedFiles.map((file) => (
              <li key={file.path} className="flex min-w-0 items-start justify-between gap-3 leading-5">
                <span className="min-w-0 break-all">{file.relativePath}</span>
                <span className="shrink-0 rounded bg-amber-100 px-1.5 font-mono text-[11px] text-amber-800">
                  {file.extension ? `.${file.extension}` : "无扩展名"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">
        {retrieval
          ? "覆盖提示：结果会标记为“相关材料分析”，只精读检索命中的材料，不代表完整覆盖目录。"
          : "覆盖提示：系统会处理全部支持材料，并在结束时展示完成、失败、跳过和待处理数量。"}
      </p>
    </div>
  )
}
