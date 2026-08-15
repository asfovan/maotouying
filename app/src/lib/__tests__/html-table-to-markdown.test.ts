import { describe, expect, it } from "vitest"
import {
  convertHtmlTableToMarkdown,
  convertHtmlTablesToMarkdown,
} from "@/lib/html-table-to-markdown"

describe("html-table-to-markdown", () => {
  it("expands colspan so every row keeps the header column count", () => {
    const markdown = convertHtmlTableToMarkdown(
      '<table border="1">'
      + "<tr><td>项目编码</td><td>项目名称</td><td>金额(元)</td></tr>"
      + '<tr><td colspan="2">金额合计(大写)伍仟元整</td><td>5,000.00</td></tr>'
      + "</table>",
    )

    expect(markdown).toBe(
      "| 项目编码 | 项目名称 | 金额(元) |\n"
      + "| --- | --- | --- |\n"
      + "| 金额合计(大写)伍仟元整 |  | 5,000.00 |",
    )
  })

  it("keeps rows aligned when rowspan spans several rows", () => {
    const markdown = convertHtmlTableToMarkdown(
      "<table>"
      + '<tr><td rowspan="3">收件人</td><td>当事人</td><td>电话</td></tr>'
      + "<tr><td>代理人</td><td>13400000000</td></tr>"
      + "<tr><td>其他</td><td></td></tr>"
      + "</table>",
    )

    // rowspan 占位后，后两行的首列必须留空而不是把内容左移一格。
    expect(markdown?.split("\n")).toEqual([
      "| 收件人 | 当事人 | 电话 |",
      "| --- | --- | --- |",
      "|  | 代理人 | 13400000000 |",
      "|  | 其他 |  |",
    ])
  })

  it("does not strip invoice cipher segments that look like html tags", () => {
    // 发票密码区含 "<3344>"、"<*6-0670" 这类片段，是核对票据真伪的关键数据。
    const markdown = convertHtmlTableToMarkdown(
      "<table><tr><td>密码区</td><td>03&lt;3344&gt;56106-0694&gt;/716&lt;*6-06702</td></tr></table>",
    )

    expect(markdown).toContain("03<3344>56106-0694>/716<*6-06702")
  })

  it("flattens line breaks inside a cell because a markdown cell is one line", () => {
    const markdown = convertHtmlTableToMarkdown(
      "<table><tr><th>法院</th></tr><tr><td>成都市青羊区人民法院<br>送达回证</td></tr></table>",
    )

    // 渲染器未启用 raw HTML，单元格里保留 <br> 只会显示成字面文本。
    expect(markdown).toContain("| 成都市青羊区人民法院 送达回证 |")
    expect(markdown).not.toContain("<br>")
  })

  it("escapes pipes so cell text cannot break the column layout", () => {
    const markdown = convertHtmlTableToMarkdown("<table><tr><td>A|B</td><td>C</td></tr></table>")

    expect(markdown).toBe("| A\\|B | C |\n| --- | --- |")
  })

  it("replaces tables inline and leaves the rest of the document untouched", () => {
    const source = "# 标题\n\n正文段落\n\n<table><tr><td>甲</td><td>乙</td></tr></table>\n\n结尾"
    const converted = convertHtmlTablesToMarkdown(source)

    expect(converted).toContain("# 标题")
    expect(converted).toContain("正文段落")
    expect(converted).toContain("| 甲 | 乙 |")
    expect(converted).toContain("结尾")
    expect(converted).not.toContain("<table>")
  })

  it("returns the input untouched when there is no html table", () => {
    const source = "# 无表格\n\n| 已经是 | markdown 表格 |\n| --- | --- |\n| 保持 | 原样 |"

    expect(convertHtmlTablesToMarkdown(source)).toBe(source)
  })

  it("uses the first meaningful thead row instead of an empty placeholder row", () => {
    const markdown = convertHtmlTableToMarkdown(
      "<table>"
      + '<thead><tr><td colspan="3"></td></tr><tr><th>项目</th><th>数量</th><th>金额</th></tr></thead>'
      + "<tbody><tr><td>工程款</td><td>1</td><td>5,000.00</td></tr></tbody>"
      + "</table>",
    )

    expect(markdown?.split("\n")).toEqual([
      "| 项目 | 数量 | 金额 |",
      "| --- | --- | --- |",
      "|  |  |  |",
      "| 工程款 | 1 | 5,000.00 |",
    ])
  })

  it("promotes the first meaningful row when an empty td row precedes the header", () => {
    const markdown = convertHtmlTableToMarkdown(
      '<table><tr><td colspan="2"></td></tr><tr><td>名称</td><td>金额</td></tr>'
      + "<tr><td>货款</td><td>100</td></tr></table>",
    )

    expect(markdown?.split("\n")).toEqual([
      "| 名称 | 金额 |",
      "| --- | --- |",
      "|  |  |",
      "| 货款 | 100 |",
    ])
  })

  it("flattens two nested tables into the outer cells without losing visible content", () => {
    const table = "<table><tr><td>外层<table><tr><td>内层甲</td><td>内层乙</td></tr></table>结尾</td>"
      + "<td><table><tr><td>第二内表</td></tr></table></td></tr></table>"
    const source = `正文${table}尾注`
    const converted = convertHtmlTablesToMarkdown(source)

    expect(convertHtmlTableToMarkdown(table)).not.toBeNull()
    expect(converted).not.toMatch(/<\/?table/i)
    for (const text of ["正文", "外层", "内层甲", "内层乙", "结尾", "第二内表", "尾注"]) {
      expect(converted).toContain(text)
    }
  })

  it("does not merge adjacent independent tables", () => {
    const source = "<table><tr><td>表一</td></tr></table>中间正文<table><tr><td>表二</td></tr></table>"
    const converted = convertHtmlTablesToMarkdown(source)

    expect(converted.match(/\| --- \|/g)).toHaveLength(2)
    expect(converted).toContain("中间正文")
    expect(converted.indexOf("表一")).toBeLessThan(converted.indexOf("中间正文"))
    expect(converted.indexOf("中间正文")).toBeLessThan(converted.indexOf("表二"))
  })

  it("salvages a table whose closing tag is missing instead of leaving raw html", () => {
    // 现场真实形态：同一区间 2 个 <table> 只有 1 个 </table>（OCR 输出不保证
    // 格式良好）。此前成对扫描的 depth 回不到 0，整段原样保留，使该段成为
    // 全文唯一带 HTML 标签的内容并拖垮整理的完整性检查。
    const source = '<table class="t"><tr><td>认领信息</td><td>住址</td></tr>'
      + "<table><tr><td>认购信息</td><td>购买人</td></tr></table>\n\n后续正文"
    const converted = convertHtmlTablesToMarkdown(source)

    expect(converted).not.toContain("<table")
    for (const text of ["认领信息", "住址", "认购信息", "购买人"]) {
      expect(converted).toContain(text)
    }
    // 表格之后的正文不得被吞进表格
    expect(converted).toContain("后续正文")
    expect(converted.indexOf("购买人")).toBeLessThan(converted.indexOf("后续正文"))
  })

  it("leaves an unclosed table alone when it has no complete row", () => {
    // 连行级结构都不完整时没有可靠边界，保留原文而不是猜。
    const source = "<table><tr><td>半行"

    expect(convertHtmlTablesToMarkdown(source)).toBe(source)
  })

  it("flattens three nested levels safely", () => {
    const source = "<table><tr><td>第一层<table><tr><td>第二层<table><tr><td>第三层</td></tr></table></td></tr></table></td></tr></table>"
    const converted = convertHtmlTablesToMarkdown(source)

    expect(converted).not.toMatch(/<\/?table/i)
    expect(converted).toContain("第一层")
    expect(converted).toContain("第二层")
    expect(converted).toContain("第三层")
  })

  it("quickly returns a large table-free document unchanged", () => {
    const source = "普通正文".repeat(315_000)

    expect(source.length).toBe(1_260_000)
    expect(convertHtmlTablesToMarkdown(source)).toBe(source)
  })

  it("keeps the original html when a table cannot be converted", () => {
    // 宁可显示原始 HTML，也不能丢内容。
    const broken = "<table><tbody></tbody></table>"

    expect(convertHtmlTableToMarkdown(broken)).toBeNull()
    expect(convertHtmlTablesToMarkdown(broken)).toBe(broken)
  })
})
