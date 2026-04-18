---
id: draft_from_template
name: 按模板起草
description: 选择一个模板，基于案件信息与模板正文生成初稿
icon: FileText
context_type: none
group: 文书起草
default_save_target: drafts
default_filename: "{templateName}-draft-{date}"
conversation_title: "按模板起草：{templateName}"
---

## User Prompt

请根据下列文书模板生成初稿，保持模板结构，并结合案件背景填充已知信息。

输出要求：
- 明确保留模板中的标题与段落层级
- 无法从现有信息确认的内容，用「[待补充]」标记
- 最后追加「风险提示」「待补充信息」「需律师复核」三节

## System Addon

本技能为“按模板起草”。
需要严格尊重模板正文结构，不得自行改成其他文体。
