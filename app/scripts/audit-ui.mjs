import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const repoRoot = resolve(appRoot, "..")
const srcRoot = join(appRoot, "src")
const uiRoot = join(srcRoot, "components/ui")
const inventoryPath = join(repoRoot, "docs/development/ui-convergence-inventory.json")
const checklistPath = join(repoRoot, "docs/development/ui-convergence-checklist.md")
const allowedStatuses = new Set(["待处理", "已同步", "已迁移", "已真机验证"])
const nativeTags = new Set(["button", "input", "textarea", "select"])
const interactiveTitleTags = new Set(["a", "button", "input", "select", "textarea", "Button"])
const localUiModules = new Set(["file-type-icon", "loading-state", "truncated-text-tooltip"])

const componentModifications = {
  button: "保留项目 action/ghost 等变体与尺寸；新增 tooltip/tooltipSide 和 unstyled 兼容入口，统一图标按钮提示并承接历史自定义布局。",
  dialog: "新增 sm/md/lg/xl/workspace 尺寸和 DialogBody；限制视口高度并固定 Header/Footer；强制渲染嵌套 Dialog Backdrop。",
  drawer: "同步 shadcn@4.1.2 base-nova Drawer 结构，底层复用 @base-ui/react@1.6.0；搜索与证据文件预览统一使用右向侧滑、模态遮罩、65%/960px 宽度和窄窗口全宽回退。",
  "alert-dialog": "同步 Base UI 结构，增加视口高度保护与 size 数据属性。",
  badge: "保留 success/warning/pending/neutral 等法律业务状态与 xs/sm/md 尺寸。",
  input: "保留既有业务 API；默认激活态使用与输入框边框同色的 1px 内描边，避免 Dialog 滚动容器裁切。",
  progress: "改用 Base UI Progress primitive，保留单一 value 与高度 className 的既有调用方式。",
  select: "同步完整 Group/Label/Separator/滚动按钮接口，保留现有 Root/Trigger/Value API。",
  sonner: "不引入 next-themes；使用 system 主题、Lucide 图标和项目 toast class。",
  switch: "同步 Base UI 状态属性并把选中面接入 control-pressed token。",
  textarea: "保留既有业务 API；默认激活态使用与文本域边框同色的 1px 内描边，避免 Dialog 滚动容器裁切。",
  tooltip: "保留项目默认 delay 兼容参数；工作区可继续使用受控 open 保证单实例显示。",
  "scroll-area": "保留 hideScrollbar 兼容属性。",
}

function collectFiles(directory, files = []) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    const stat = statSync(path)
    if (stat.isDirectory()) collectFiles(path, files)
    else if (path.endsWith(".tsx") || path.endsWith(".ts")) files.push(path)
  }
  return files
}

function relativeToApp(path) {
  return relative(appRoot, path).replaceAll("\\", "/")
}

function tagName(node, sourceFile) {
  return node.tagName.getText(sourceFile)
}

function jsxAttribute(node, name, sourceFile) {
  return node.attributes.properties.find(
    (attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === name,
  )
}

function stringAttributeValue(attribute) {
  return attribute?.initializer && ts.isStringLiteral(attribute.initializer)
    ? attribute.initializer.text
    : null
}

function scan() {
  const violations = []
  const consumers = new Map()
  const dialogs = []
  const nativeControls = []
  const overlays = []
  const dialogContentFiles = new Set()
  const dialogBodyFiles = new Set()
  const files = collectFiles(srcRoot)

  for (const path of files) {
    const file = relativeToApp(path)
    const isUiFile = path.startsWith(`${uiRoot}/`)
    const source = readFileSync(path, "utf8")
    const sourceFile = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const dialogCounts = new Map()

    for (const statement of sourceFile.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const moduleName = statement.moduleSpecifier.text
      if (!isUiFile && (moduleName.startsWith("@base-ui/react") || moduleName === "react-resizable-panels")) {
        violations.push(`${file}: 业务代码禁止直接导入 ${moduleName}`)
      }
      const match = /^@\/components\/ui\/(.+)$/.exec(moduleName)
      if (match) {
        const module = match[1]
        if (!consumers.has(module)) consumers.set(module, new Set())
        if (file !== `src/components/ui/${module}.tsx`) consumers.get(module).add(file)
      }
    }

    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = tagName(node, sourceFile)
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1

        if (!isUiFile && nativeTags.has(tag)) {
          nativeControls.push({ file, tag, line })
        }

        if (!isUiFile && interactiveTitleTags.has(tag) && jsxAttribute(node, "title", sourceFile)) {
          violations.push(`${file}:${line}: 交互控件 ${tag} 禁止使用 title，请使用 Tooltip/tooltip`)
        }

        if (!isUiFile && (tag === "Dialog" || tag === "AlertDialog")) {
          const ordinal = (dialogCounts.get(tag) ?? 0) + 1
          dialogCounts.set(tag, ordinal)
          dialogs.push({
            id: `${file}#${tag}#${ordinal}`,
            file,
            kind: tag,
          })
        }

        if (!isUiFile && tag === "DialogContent") {
          dialogContentFiles.add(file)
          if (!jsxAttribute(node, "size", sourceFile)) {
            violations.push(`${file}:${line}: DialogContent 必须显式声明 size`)
          }
        }

        if (!isUiFile && tag === "DialogBody") dialogBodyFiles.add(file)

        const role = stringAttributeValue(jsxAttribute(node, "role", sourceFile))
        if (!isUiFile && (role === "dialog" || role === "alertdialog")) {
          overlays.push({ file, role, line })
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
  }

  for (const file of dialogContentFiles) {
    if (!dialogBodyFiles.has(file)) {
      violations.push(`${file}: DialogContent 消费者必须登记并使用 DialogBody`)
    }
  }

  return {
    components: readdirSync(uiRoot)
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => name.replace(/\.tsx$/, ""))
      .sort(),
    consumers: new Map([...consumers].map(([module, paths]) => [module, [...paths].sort()])),
    dialogs: dialogs.sort((left, right) => left.id.localeCompare(right.id)),
    nativeControls,
    overlays,
    violations,
  }
}

function createInventory(current, result) {
  const previousComponents = new Map((current?.components ?? []).map((item) => [item.module, item]))
  const previousDialogs = new Map((current?.dialogs ?? []).map((item) => [item.id, item]))

  return {
    schemaVersion: 2,
    phase: "PHASE 1",
    phaseStatus: current?.phaseStatus ?? "壳层已实现，UI 基础组件收口进行中",
    upstream: {
      shadcn: "4.1.2",
      style: "base-nova",
      checkedAt: "2026-07-20",
    },
    toastSelection: current?.toastSelection ?? {
      selected: "emilkowalski/sonner@2.0.7",
      reason: "shadcn base-nova 官方集成，API 小且可保留现有 showToast/showErrorToast 兼容入口。",
      candidates: [
        { repository: "emilkowalski/sonner", version: "2.0.7", license: "MIT", stars: 12674, pushedAt: "2025-12-23", result: "采用" },
        { repository: "timolins/react-hot-toast", version: "2.6.0", license: "MIT", stars: 10957, pushedAt: "2025-08-16", result: "未采用：需自行维护 shadcn 视觉适配" },
        { repository: "fkhadra/react-toastify", version: "11.1.0", license: "MIT", stars: 13437, pushedAt: "2026-04-19", result: "未采用：能力和样式层较重" },
      ],
    },
    components: result.components.map((module) => {
      const previous = previousComponents.get(module)
      return {
        module,
        upstream: previous?.upstream ?? (localUiModules.has(module) ? "本地扩展" : `shadcn@4.1.2 base-nova/${module}`),
        status: previous?.status ?? "已同步",
        consumers: result.consumers.get(module) ?? [],
        modifications: previous?.modifications ?? componentModifications[module] ?? "同步上游结构并接入项目主题 token；保留既有业务 API。",
      }
    }),
    dialogs: result.dialogs.map((dialog) => {
      const previous = previousDialogs.get(dialog.id)
      return {
        ...dialog,
        status: previous?.status ?? "已迁移",
        checks: previous?.checks ?? {
          normal: "待处理",
          disabled: "待处理",
          loading: "待处理",
          error: "待处理",
          longContent: "待处理",
        },
      }
    }),
    exceptions: current?.exceptions ?? {
      nativeControls: [],
      overlays: [
        {
          id: "mandatory-update-alertdialog",
          file: "src/components/update/mandatory-update-dialog.tsx",
          role: "alertdialog",
          count: 1,
          reason: "强制升级不可关闭，需要专用 z-index、阻止 Esc，并在下载/安装期间持续锁定主应用。",
          status: "已迁移",
        },
      ],
    },
    windowsMatrix: current?.windowsMatrix ?? {
      defaultWindow: "待处理",
      min640x520: "待处理",
      scale125: "待处理",
    },
    acceptedBatches: current?.acceptedBatches ?? [],
    deferredVerification: current?.deferredVerification ?? {
      components: {},
      dialogs: {},
      exceptions: {},
      windowsMatrix: {},
    },
    userAccepted: current?.userAccepted ?? false,
  }
}

function getDeferral(inventory, group, id) {
  return inventory.deferredVerification?.[group]?.[id] ?? null
}

function formatDeferral(inventory, group, id) {
  const deferral = getDeferral(inventory, group, id)
  return deferral ? `${deferral.phase}：${deferral.reason}` : "—"
}

function renderChecklist(inventory) {
  const componentVerified = inventory.components.filter((item) => item.status === "已真机验证").length
  const dialogVerified = inventory.dialogs.filter((item) => item.status === "已真机验证").length
  const lines = [
    "# PHASE 1 UI 基础组件收口清单",
    "",
    "> 本文由 `app/scripts/audit-ui.mjs --update-inventory` 生成；完整机器可读清单见 `ui-convergence-inventory.json`。",
    "> Windows 真机入口与操作步骤见 `ui-convergence-windows-guide.md`。",
    "",
    `- 当前状态：${inventory.phaseStatus}`,
    `- UI 组件：${componentVerified}/${inventory.components.length} 已真机验证`,
    `- Dialog/AlertDialog：${dialogVerified}/${inventory.dialogs.length} 已真机验证`,
    `- 已验收批次：${inventory.acceptedBatches.length > 0 ? inventory.acceptedBatches.join("、") : "无"}`,
    `- 当前门禁范围用户明确验收：${inventory.userAccepted ? "是" : "否"}`,
    "",
    "## Toast 开源方案",
    "",
    "| 仓库 | 版本 | 许可证 | GitHub stars | 最近推送 | 结论 |",
    "| --- | --- | --- | ---: | --- | --- |",
    ...inventory.toastSelection.candidates.map((item) => `| ${item.repository} | ${item.version} | ${item.license} | ${item.stars} | ${item.pushedAt} | ${item.result} |`),
    "",
    "## UI 组件",
    "",
    "| 模块 | 上游 | 状态 | 延后验证 | 消费者数 | 本地改造 |",
    "| --- | --- | --- | --- | ---: | --- |",
    ...inventory.components.map((item) => `| ${item.module} | ${item.upstream} | ${item.status} | ${formatDeferral(inventory, "components", item.module).replaceAll("|", "\\|")} | ${item.consumers.length} | ${item.modifications.replaceAll("|", "\\|")} |`),
    "",
    "## Dialog / AlertDialog",
    "",
    "| 消费者 | 类型 | 状态 | 延后验证 | 正常 | 禁用 | 加载 | 错误 | 长内容 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...inventory.dialogs.map((item) => `| ${item.file} | ${item.kind} | ${item.status} | ${formatDeferral(inventory, "dialogs", item.id).replaceAll("|", "\\|")} | ${item.checks.normal} | ${item.checks.disabled} | ${item.checks.loading} | ${item.checks.error} | ${item.checks.longContent} |`),
    "",
    "## 显式例外",
    "",
    ...inventory.exceptions.overlays.map((item) => `- ${item.file}：${item.reason}（${item.status}；延后验证：${formatDeferral(inventory, "exceptions", item.id)}）`),
    ...(inventory.exceptions.nativeControls.length === 0 ? ["- 原生交互控件：无例外。"] : inventory.exceptions.nativeControls.map((item) => `- ${item.file} / ${item.tag}：${item.reason}（${item.status}）`)),
    "",
    "## Windows 真机矩阵",
    "",
    `- 默认窗口：${inventory.windowsMatrix.defaultWindow}；延后验证：${formatDeferral(inventory, "windowsMatrix", "defaultWindow")}`,
    `- 640×520：${inventory.windowsMatrix.min640x520}；延后验证：${formatDeferral(inventory, "windowsMatrix", "min640x520")}`,
    `- 125% 缩放：${inventory.windowsMatrix.scale125}；延后验证：${formatDeferral(inventory, "windowsMatrix", "scale125")}`,
    "",
    "当前门禁范围必须全部真机验证；延后项目必须登记目标 PHASE 与原因，并在对应阶段完成前清零。",
    "",
  ]
  return lines.join("\n")
}

function compareInventory(inventory, result) {
  const violations = [...result.violations]
  const registeredComponents = new Map(inventory.components.map((item) => [item.module, item]))
  const actualComponents = new Set(result.components)

  for (const module of result.components) {
    const registered = registeredComponents.get(module)
    if (!registered) {
      violations.push(`未登记 UI 组件: ${module}`)
      continue
    }
    if (!allowedStatuses.has(registered.status)) violations.push(`${module}: 非法状态 ${registered.status}`)
    if (!registered.upstream?.trim() || !registered.modifications?.trim()) violations.push(`${module}: 上游或改造点未登记`)
    const actualConsumers = JSON.stringify(result.consumers.get(module) ?? [])
    if (JSON.stringify(registered.consumers) !== actualConsumers) violations.push(`${module}: 消费者清单漂移，请运行 npm run audit:ui:update`)
  }
  for (const module of registeredComponents.keys()) {
    if (!actualComponents.has(module)) violations.push(`清单中存在已删除 UI 组件: ${module}`)
  }

  const actualDialogIds = result.dialogs.map((item) => item.id)
  const registeredDialogIds = inventory.dialogs.map((item) => item.id)
  if (JSON.stringify(actualDialogIds) !== JSON.stringify(registeredDialogIds)) {
    violations.push("Dialog/AlertDialog 清单漂移，请运行 npm run audit:ui:update")
  }

  for (const item of result.nativeControls) {
    const exception = inventory.exceptions.nativeControls.find((entry) => entry.file === item.file && entry.tag === item.tag)
    if (!exception) violations.push(`${item.file}:${item.line}: 未登记原生 ${item.tag}`)
  }
  for (const exception of inventory.exceptions.nativeControls) {
    if (!exception.reason?.trim()) violations.push(`${exception.file}: 原生控件例外缺少原因`)
    const count = result.nativeControls.filter((item) => item.file === exception.file && item.tag === exception.tag).length
    if (count !== exception.count) violations.push(`${exception.file}: 原生 ${exception.tag} 例外数量应为 ${exception.count}，实际 ${count}`)
  }

  for (const overlay of result.overlays) {
    const exception = inventory.exceptions.overlays.find((item) => item.file === overlay.file && item.role === overlay.role)
    if (!exception) violations.push(`${overlay.file}:${overlay.line}: 自定义 ${overlay.role} 未登记`)
  }
  for (const exception of inventory.exceptions.overlays) {
    if (!exception.reason?.trim()) violations.push(`${exception.file}: 浮层例外缺少原因`)
    const count = result.overlays.filter((item) => item.file === exception.file && item.role === exception.role).length
    if (count !== exception.count) violations.push(`${exception.file}: ${exception.role} 例外数量应为 ${exception.count}，实际 ${count}`)
  }

  const deferralGroups = inventory.deferredVerification ?? {}
  const validIds = {
    components: new Set(result.components),
    dialogs: new Set(result.dialogs.map((item) => item.id)),
    exceptions: new Set(Object.values(inventory.exceptions).flat().map((item) => item.id)),
    windowsMatrix: new Set(Object.keys(inventory.windowsMatrix)),
  }
  for (const [group, entries] of Object.entries(deferralGroups)) {
    if (!(group in validIds) || !entries || typeof entries !== "object") {
      violations.push(`非法延后验证分组：${group}`)
      continue
    }
    for (const [id, deferral] of Object.entries(entries)) {
      if (!validIds[group].has(id)) violations.push(`延后验证引用不存在：${group}/${id}`)
      if (!/^PHASE (?:[2-9]|1[01])$/.test(deferral?.phase ?? "")) {
        violations.push(`${group}/${id}: 延后验证目标 PHASE 非法`)
      }
      if (!deferral?.reason?.trim()) violations.push(`${group}/${id}: 延后验证缺少原因`)
    }
  }

  return violations
}

function gateViolations(inventory) {
  const violations = []
  const pendingComponents = inventory.components.filter((component) => (
    component.status !== "已真机验证"
    && !getDeferral(inventory, "components", component.module)
  ))
  if (pendingComponents.length > 0) violations.push(`${pendingComponents.length} 个 UI 组件尚未真机验证`)

  const pendingDialogs = inventory.dialogs.filter((dialog) => (
    dialog.status !== "已真机验证"
    && !getDeferral(inventory, "dialogs", dialog.id)
  ))
  if (pendingDialogs.length > 0) violations.push(`${pendingDialogs.length} 个 Dialog/AlertDialog 尚未真机验证`)

  let pendingDialogChecks = 0
  for (const dialog of inventory.dialogs) {
    if (getDeferral(inventory, "dialogs", dialog.id)) continue
    for (const status of Object.values(dialog.checks)) {
      if (status !== "已真机验证" && !status.startsWith("不适用：")) pendingDialogChecks += 1
    }
  }
  if (pendingDialogChecks > 0) violations.push(`${pendingDialogChecks} 个弹窗状态项尚未验证`)

  let pendingExceptions = 0
  for (const group of Object.values(inventory.exceptions)) {
    for (const exception of group) {
      if (!exception.reason?.trim()) violations.push(`${exception.file}: 例外缺少原因`)
      if (
        exception.status !== "已真机验证"
        && !getDeferral(inventory, "exceptions", exception.id)
      ) pendingExceptions += 1
    }
  }
  if (pendingExceptions > 0) violations.push(`${pendingExceptions} 个显式例外尚未真机验证`)

  const pendingMatrix = Object.entries(inventory.windowsMatrix).filter(([name, status]) => (
    status !== "已真机验证"
    && !getDeferral(inventory, "windowsMatrix", name)
  ))
  if (pendingMatrix.length > 0) violations.push(`Windows 真机矩阵尚未完成：${pendingMatrix.map(([name]) => name).join("、")}`)
  for (const batch of [1, 2, 3, 4]) {
    if (!inventory.acceptedBatches.includes(batch)) violations.push(`真机验收批次 ${batch} 尚未通过`)
  }
  if (!inventory.userAccepted) violations.push("用户尚未明确验收当前 PHASE 1 门禁范围")
  return violations
}

const result = scan()
const update = process.argv.includes("--update-inventory")
const gate = process.argv.includes("--gate")

if (update) {
  const current = existsSync(inventoryPath) ? JSON.parse(readFileSync(inventoryPath, "utf8")) : null
  const inventory = createInventory(current, result)
  writeFileSync(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`)
  writeFileSync(checklistPath, renderChecklist(inventory))
  console.log(`已更新 UI 清单：${inventory.components.length} 个组件，${inventory.dialogs.length} 个 Dialog/AlertDialog。`)
  process.exit(0)
}

if (!existsSync(inventoryPath)) {
  console.error("缺少 UI 收口清单，请先运行 npm run audit:ui:update")
  process.exit(1)
}

const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"))
const violations = compareInventory(inventory, result)
if (gate) violations.push(...gateViolations(inventory))

if (violations.length > 0) {
  console.error(`UI 审计失败（${violations.length} 项）：`)
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log(`UI 审计通过：${result.components.length} 个组件，${result.dialogs.length} 个 Dialog/AlertDialog，0 个未登记原生控件。`)
