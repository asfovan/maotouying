import type { ChatMessage } from "@/lib/llm-client"

export type ContractType = "labor" | "real-estate" | "service" | "loan" | "general"
export type ContractPerspective = "party-a" | "party-b" | "neutral"
export type ContractFocusArea =
  | "breach"
  | "amount"
  | "term"
  | "dispute"
  | "confidentiality"

export interface ContractReviewConfig {
  contractType: ContractType
  perspective: ContractPerspective
  focusAreas: ContractFocusArea[]
}

export interface ContractElements {
  party_a: string
  party_b: string
  contract_type: string
  subject: string
  amount: string | null
  start_date: string | null
  end_date: string | null
  jurisdiction: string | null
  key_obligations: string[]
}

export interface ContractRisk {
  severity: "high" | "medium" | "low"
  category: string
  clause_reference: string
  description: string
  suggestion: string
}

export interface ContractRisksOutput {
  risks: ContractRisk[]
}

export interface ContractSummary {
  overall_assessment: "high_risk" | "medium_risk" | "low_risk"
  summary: string
  top_priorities: string[]
}

export interface ContractReviewResult {
  elements: ContractElements
  risks: ContractRisk[]
  summary: ContractSummary
}

export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  labor: "劳动合同",
  "real-estate": "房产合同",
  service: "服务合同",
  loan: "借款合同",
  general: "通用合同",
}

export const CONTRACT_PERSPECTIVE_LABELS: Record<ContractPerspective, string> = {
  "party-a": "甲方",
  "party-b": "乙方",
  neutral: "中立审查",
}

export const CONTRACT_FOCUS_LABELS: Record<ContractFocusArea, string> = {
  breach: "违约责任",
  amount: "金额条款",
  term: "期限条款",
  dispute: "争议解决",
  confidentiality: "保密条款",
}

export const CONTRACT_TYPE_OPTIONS = Object.entries(CONTRACT_TYPE_LABELS).map(([value, label]) => ({
  value: value as ContractType,
  label,
}))

export const CONTRACT_PERSPECTIVE_OPTIONS = Object.entries(CONTRACT_PERSPECTIVE_LABELS).map(
  ([value, label]) => ({
    value: value as ContractPerspective,
    label,
  }),
)

export const CONTRACT_FOCUS_OPTIONS = Object.entries(CONTRACT_FOCUS_LABELS).map(([value, label]) => ({
  value: value as ContractFocusArea,
  label,
}))

export const DEFAULT_CONTRACT_REVIEW_CONFIG: ContractReviewConfig = {
  contractType: "general",
  perspective: "neutral",
  focusAreas: ["breach", "amount", "term"],
}

function joinFocusAreas(focusAreas: ContractFocusArea[]) {
  if (focusAreas.length === 0) {
    return "未额外指定"
  }

  return focusAreas.map((item) => CONTRACT_FOCUS_LABELS[item]).join("、")
}

function buildJsonOutputRules(schemaText: string) {
  return [
    "你是律师合同审查助手。",
    "输出必须是一个 JSON 对象，不要输出 Markdown、解释、标题、代码围栏或额外文字。",
    "信息缺失时使用 null 或空数组，不要猜测。",
    schemaText,
  ].join("\n")
}

export function buildElementsMessages(filePath: string, contractText: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildJsonOutputRules(
        [
          "请提取合同要素，并严格使用以下 JSON schema：",
          "{",
          '  "party_a": "string",',
          '  "party_b": "string",',
          '  "contract_type": "string",',
          '  "subject": "string",',
          '  "amount": "string | null",',
          '  "start_date": "string | null",',
          '  "end_date": "string | null",',
          '  "jurisdiction": "string | null",',
          '  "key_obligations": ["string"]',
          "}",
        ].join("\n"),
      ),
    },
    {
      role: "user",
      content: [
        `文件路径：${filePath}`,
        "请先识别合同主体、合同类型、金额、期限、争议解决和核心义务。",
        "合同原文如下：",
        contractText,
      ].join("\n\n"),
    },
  ]
}

export function buildRisksMessages(
  contractText: string,
  elements: ContractElements,
  config: ContractReviewConfig,
): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildJsonOutputRules(
        [
          "你正在为律师做合同风险扫描。",
          "重点结合用户立场和重点关注项，识别偏重、缺漏、歧义、履约风险和争议风险。",
          "输出 JSON schema：",
          "{",
          '  "risks": [',
          "    {",
          '      "severity": "high | medium | low",',
          '      "category": "string",',
          '      "clause_reference": "string",',
          '      "description": "string",',
          '      "suggestion": "string"',
          "    }",
          "  ]",
          "}",
        ].join("\n"),
      ),
    },
    {
      role: "user",
      content: [
        `代理立场：${CONTRACT_PERSPECTIVE_LABELS[config.perspective]}`,
        `重点关注：${joinFocusAreas(config.focusAreas)}`,
        "已提取合同要素：",
        JSON.stringify(elements, null, 2),
        "合同原文如下：",
        contractText,
      ].join("\n\n"),
    },
  ]
}

export function buildContractChunkMessages(
  filePath: string,
  chunkLabel: string,
  contractText: string,
  config: ContractReviewConfig,
): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildJsonOutputRules(
        [
          "你正在分块审查一份合同。只根据当前文本块提取可核对的信息，不得假设其他块内容。",
          "请同时返回当前块能确认的合同要素和风险；缺失字段使用 null、空字符串或空数组。",
          "输出 JSON schema：",
          "{",
          '  "elements": {',
          '    "party_a": "string",',
          '    "party_b": "string",',
          '    "contract_type": "string",',
          '    "subject": "string",',
          '    "amount": "string | null",',
          '    "start_date": "string | null",',
          '    "end_date": "string | null",',
          '    "jurisdiction": "string | null",',
          '    "key_obligations": ["string"]',
          "  },",
          '  "risks": [',
          "    {",
          '      "severity": "high | medium | low",',
          '      "category": "string",',
          '      "clause_reference": "string",',
          '      "description": "string",',
          '      "suggestion": "string"',
          "    }",
          "  ]",
          "}",
        ].join("\n"),
      ),
    },
    {
      role: "user",
      content: [
        `文件路径：${filePath}`,
        `当前文本块：${chunkLabel}`,
        `代理立场：${CONTRACT_PERSPECTIVE_LABELS[config.perspective]}`,
        `重点关注：${joinFocusAreas(config.focusAreas)}`,
        "合同当前文本块如下：",
        contractText,
      ].join("\n\n"),
    },
  ]
}

export function buildSummaryMessages(
  elements: ContractElements,
  risks: ContractRisk[],
  totalRiskCount = risks.length,
): ChatMessage[] {
  return [
    {
      role: "system",
      content: buildJsonOutputRules(
        [
          "请给出合同综合评估，要求结论谨慎、可复核。",
          "输出 JSON schema：",
          "{",
          '  "overall_assessment": "high_risk | medium_risk | low_risk",',
          '  "summary": "string",',
          '  "top_priorities": ["string"]',
          "}",
        ].join("\n"),
      ),
    },
    {
      role: "user",
      content: [
        "合同要素：",
        JSON.stringify(elements, null, 2),
        "风险扫描结果：",
        JSON.stringify({ risks }, null, 2),
        ...(totalRiskCount > risks.length
          ? [`风险总数为 ${totalRiskCount}，以上按严重程度优先纳入 ${risks.length} 条；不得据此降低整体风险等级。`]
          : []),
        "请仅基于以上已分块提取并去重的结构化结果生成综合评估。",
      ].join("\n\n"),
    },
  ]
}
