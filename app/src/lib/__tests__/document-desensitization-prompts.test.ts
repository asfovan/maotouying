import { describe, expect, it } from "vitest"
import {
  buildDocumentDesensitizationEntityMessages,
  DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
  DESENSITIZATION_FIELD_DEFINITIONS,
  getActiveCustomDesensitizationFields,
  getConfiguredFieldTitles,
  validateDocumentDesensitizationConfig,
  type DocumentDesensitizationConfig,
} from "@/lib/document-desensitization-prompts"

describe("document-desensitization-prompts", () => {
  it("uses the current starter field set as the default configuration", () => {
    expect(DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG.selectedFieldIds).toEqual(
      DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id),
    )
    expect(DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id)).not.toContain("alias_terms")
    expect(DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.id)).not.toContain(
      "entity_alias_merge",
    )
    expect(DESENSITIZATION_FIELD_DEFINITIONS.map((field) => field.title)).toEqual(
      expect.arrayContaining(["电话号码", "身份证号", "地址与住址信息", "案号"]),
    )
  })

  it("renders only entity extraction and active custom rules into the prompt", () => {
    const config: DocumentDesensitizationConfig = {
      selectedFieldIds: ["phone_number", "address"],
      fieldOverrides: {
        address: {
          title: "联系地址",
          description: "抽取地址关键词后的值。",
        },
      },
      customFields: [
        {
          id: "custom-1",
          title: "银行卡号",
          description: "触发关键词：银行卡号；整体替换为 xxxxxxxx。",
        },
        { id: "custom-empty", title: "", description: "" },
      ],
    }

    const messages = buildDocumentDesensitizationEntityMessages(
      "materials/demo.md",
      "联系地址：深圳市南山区；电话：13800000000",
      config,
    )

    expect(messages[0]?.content).toContain("本次允许输出的实体 key：addresses, customMatches")
    expect(messages[0]?.content).toContain('"addresses"')
    expect(messages[0]?.content).toContain('"customMatches"')
    expect(messages[0]?.content).not.toContain('"persons"')
    expect(messages[1]?.content).toContain("联系地址")
    expect(messages[1]?.content).toContain("抽取地址关键词后的值。")
    expect(messages[1]?.content).toContain('"id": "custom-1"')
    expect(messages[1]?.content).toContain("联系地址：深圳市南山区")
    expect(getActiveCustomDesensitizationFields(config)).toHaveLength(1)
  })

  it("labels chunked prompts and carries previous entity context", () => {
    const messages = buildDocumentDesensitizationEntityMessages(
      "materials/demo.md",
      "第一段\n第二段",
      DEFAULT_DOCUMENT_DESENSITIZATION_CONFIG,
      {
        chunkIndex: 2,
        chunkTotal: 5,
        previouslyIdentified: {
          persons: ["张三"],
          companies: ["深圳市张三工程有限公司"],
          customByFieldId: { custom_1: ["6222000000000000"] },
        },
      },
    )

    expect(messages[0]?.content).toContain("只返回小 JSON")
    expect(messages[0]?.content).toContain("精确连续子串")
    expect(messages[1]?.content).toContain("当前分块：2/5")
    expect(messages[1]?.content).toContain("张三")
    expect(messages[1]?.content).toContain("深圳市张三工程有限公司")
  })

  it("requires at least one preset or complete custom rule", () => {
    expect(validateDocumentDesensitizationConfig({
      selectedFieldIds: [],
      customFields: [{ id: "custom-1", title: "地址", description: "" }],
    })).toBeTruthy()

    expect(validateDocumentDesensitizationConfig({
      selectedFieldIds: [],
      customFields: [{ id: "custom-1", title: "地址", description: "替换地址正文。" }],
    })).toBeNull()

    expect(validateDocumentDesensitizationConfig({
      selectedFieldIds: [],
      customFields: [{
        id: "custom-1",
        title: "地址",
        description: "替换地址正文。",
        enabled: false,
      }],
    })).toBeTruthy()
  })

  it("filters legacy removed field ids when reading older configs", () => {
    const legacyConfig = {
      selectedFieldIds: ["alias_terms", "entity_alias_merge", "phone_number"],
      customFields: [],
    } as unknown as DocumentDesensitizationConfig

    expect(getConfiguredFieldTitles(legacyConfig)).toEqual(["电话号码"])
  })
})
