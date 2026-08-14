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

  it("keeps the original html when a table cannot be converted", () => {
    // 宁可显示原始 HTML，也不能丢内容。
    const broken = "<table><tbody></tbody></table>"

    expect(convertHtmlTableToMarkdown(broken)).toBeNull()
    expect(convertHtmlTablesToMarkdown(broken)).toBe(broken)
  })
})
