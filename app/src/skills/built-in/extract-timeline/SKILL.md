---
id: extract_timeline
name: 生成事实时间线
description: 从目录材料中提取关键日期并生成时间线 Markdown
icon: Calendar
context_type: folder
group: 事实整理
default_save_target: notes
default_filename: "{foldername}-timeline-{date}"
conversation_title: "事实时间线：{basename}/"
---

## User Prompt

请基于目录 `@{basename}/`（{relative_path}）下的材料，提取事实时间线，并直接输出可写入 `timeline.md` 的完整 Markdown。

调用建议：
1. 先用 search_in_directory 在该目录中搜索常见日期模式，例如：
   - `\d{4}年\d{1,2}月\d{1,2}日`
   - `\d{4}-\d{1,2}-\d{1,2}`
   - `\d{4}/\d{1,2}/\d{1,2}`
   各做一次搜索，综合命中列表
2. 对命中多的文件 read_file 读取相关段落
3. 如果 `{case_path}/.zhenguo/timeline.md` 已存在，请先调用 read_file 读取现有时间线，并将旧事件与本次新提取的事件合并、去重、按时间顺序重排
4. 最终输出必须是“完整的最新时间线全文”，前端会直接用你的输出覆盖写入 `timeline.md`
5. 整理为纯时间线 Markdown，格式要求：
   - 只允许使用 `#`、`##`、`###`、`-` 四种层级
   - `#` 表示年份，例如 `# 2026年`
   - `##` 表示月份，例如 `## 3月`
   - `###` 表示具体日期，例如 `### 3月20日`
   - `-` 表示事件条目；如需补充说明，可在该条目下使用两个空格缩进的 `-`
   - 无法确认日期的事件统一放到 `# 日期不明`
6. 每条事件尽量包含关键主体、金额、动作和材料依据；材料路径可写在事件末尾括号中，例如 `（依据：materials/evidence/e-02.pdf）`
7. 不要输出 Markdown 表格，不要输出额外说明、小结、风险提示或“需律师复核”段落

## System Addon

本技能是时间线专用例外。
最终输出必须是可直接覆盖写入 `timeline.md` 的纯 Markdown 树，不要输出前言、总结、风险提示、待补充信息、需律师复核，也不要输出 Markdown 表格。
如果某条事实缺少精确日期，但可以确认年份或月份，仍应放在对应的 `#` / `##` 节点下；只有完全无法判断日期时，才放到 `# 日期不明`。
