import { describe, expect, it } from "vitest"
import {
  applyLocalEntityReplacements,
  applyRegexFields,
  createDocumentDesensitizationRegistry,
  snapshotDocumentDesensitizationRegistry,
  type DocumentDesensitizationEntities,
} from "@/lib/document-desensitization-entity-replace"
import type { DocumentDesensitizationConfig } from "@/lib/document-desensitization-prompts"

function config(
  selectedFieldIds: DocumentDesensitizationConfig["selectedFieldIds"],
): DocumentDesensitizationConfig {
  return {
    selectedFieldIds,
    customFields: [],
  }
}

describe("document-desensitization-entity-replace", () => {
  it("applies pure regex fields without touching unsupported contexts", () => {
    const result = applyRegexFields(
      [
        "统一社会信用代码：91350200MA2ABCDEF1",
        "随机编号 91350200MA2ZZZZZZ9 不应替换",
        "身份证号：110101199001011234",
        "电话：13800000000",
        "1990年1月2日出生",
        "案号：（2011）深福法民二初字第0000号",
        "文号：第123456号",
        "编号为0000000000号的汇票",
      ].join("\n"),
      config([
        "unified_credit_code",
        "id_number",
        "phone_number",
        "birth_date",
        "case_number",
        "document_number",
        "bill_number",
      ]),
    )

    expect(result.text).toContain("统一社会信用代码：xxxxxxxx")
    expect(result.text).toContain("随机编号 91350200MA2ZZZZZZ9 不应替换")
    expect(result.text).toContain("身份证号：xxxxxxxx")
    expect(result.text).toContain("电话：xxxxxxxx")
    expect(result.text).toContain("xxxxxxxx出生")
    expect(result.text).toContain("案号：（2011）********号")
    expect(result.text).toContain("文号：第********号")
    expect(result.text).toContain("编号为******号的汇票")
    expect(result.count).toBe(7)
  })

  it("replaces extracted persons, companies, addresses and custom matches locally", () => {
    const registry = createDocumentDesensitizationRegistry()
    const currentConfig: DocumentDesensitizationConfig = {
      selectedFieldIds: ["personal_name", "company_name", "address"],
      customFields: [
        {
          id: "custom-bank",
          title: "银行卡号",
          description: "替换银行卡号。",
        },
      ],
    }
    const entities: DocumentDesensitizationEntities = {
      persons: ["张三", "欧阳明"],
      companies: [
        {
          fullName: "深圳市张三工程有限公司",
          prefix: "深圳",
          aliases: ["张三公司"],
        },
      ],
      addresses: [{ keyword: "住址", value: "广东省深圳市南山区" }],
      customMatches: [
        {
          fieldId: "custom-bank",
          matches: [{ original: "6222000000000000", replacement: "xxxxxxxx" }],
        },
      ],
      notes: "",
      needsHumanReview: [],
    }

    const result = applyLocalEntityReplacements(
      "张三与欧阳明住址：广东省深圳市南山区。\n深圳市张三工程有限公司（以下简称张三公司）向张三公司账户6222000000000000转账。",
      entities,
      registry,
      currentConfig,
    )

    expect(result.text).toBe(
      "张某与欧阳某住址：xxxxxxxx。\n深圳A公司（以下简称深圳A公司）向深圳A公司账户xxxxxxxx转账。",
    )
    expect(result.count).toBe(7)
    expect(result.fieldStats.find((field) => field.title === "姓名")?.count).toBe(2)
    expect(result.fieldStats.find((field) => field.title === "公司信息")?.count).toBe(3)
    expect(result.fieldStats.find((field) => field.title === "地址与住址信息")?.count).toBe(1)
    expect(result.fieldStats.find((field) => field.title === "银行卡号")?.count).toBe(1)
  })

  it("keeps company and person mappings stable across chunks", () => {
    const registry = createDocumentDesensitizationRegistry()
    const currentConfig = config(["personal_name", "company_name"])

    const first = applyLocalEntityReplacements(
      "张三任职于深圳市张三工程有限公司。",
      {
        persons: ["张三"],
        companies: [{ fullName: "深圳市张三工程有限公司", prefix: "深圳" }],
        addresses: [],
        customMatches: [],
        notes: "",
        needsHumanReview: [],
      },
      registry,
      currentConfig,
    )
    const second = applyLocalEntityReplacements(
      "深圳市张三工程有限公司与广州李四科技有限公司签约，张三在场。",
      {
        persons: ["张三"],
        companies: [
          { fullName: "深圳市张三工程有限公司", prefix: "深圳" },
          { fullName: "广州李四科技有限公司", prefix: "广州" },
        ],
        addresses: [],
        customMatches: [],
        notes: "",
        needsHumanReview: [],
      },
      registry,
      currentConfig,
    )

    expect(first.text).toBe("张某任职于深圳A公司。")
    expect(second.text).toBe("深圳A公司与广州B公司签约，张某在场。")
    expect(snapshotDocumentDesensitizationRegistry(registry).companies).toEqual([
      "深圳市张三工程有限公司",
      "广州李四科技有限公司",
    ])
  })

  it("keeps the first company pseudonym when later chunks imply a conflicting one", () => {
    const registry = createDocumentDesensitizationRegistry()
    const currentConfig = config(["company_name"])

    const first = applyLocalEntityReplacements(
      "深圳市张三工程有限公司签约。",
      {
        persons: [],
        companies: [{ fullName: "深圳市张三工程有限公司", prefix: "深圳" }],
        addresses: [],
        customMatches: [],
        notes: "",
        needsHumanReview: [],
      },
      registry,
      currentConfig,
    )
    const second = applyLocalEntityReplacements(
      "深圳市张三工程有限公司履约。",
      {
        persons: [],
        companies: [{ fullName: "深圳市张三工程有限公司", prefix: "深圳市" }],
        addresses: [],
        customMatches: [],
        notes: "",
        needsHumanReview: [],
      },
      registry,
      currentConfig,
    )

    expect(first.text).toBe("深圳A公司签约。")
    expect(second.text).toBe("深圳A公司履约。")
    expect(second.notes.join("；")).toContain("出现了多个化名")
    expect(second.notes.join("；")).toContain("已统一为『深圳A公司』")
  })
})
