---
id: summarize_file
name: 总结当前文件
description: 基于选中文件生成结构化摘要，含风险提示与待补充信息
icon: FileText
context_type: file
group: 文档摘要
default_save_target: notes
default_filename: "{filestem}-summary-{date}"
conversation_title: "总结文件：{basename}"
---

## User Prompt

请总结 `@{basename}`（{relative_path}）。

请调用 read_file 读取该文件内容，然后按以下结构输出：
- 一、基本情况（文件类型、当事人、主要对象）
- 二、关键条款/关键事实
- 三、关键金额 / 日期 / 数量
- 四、文件性质判断（合同 / 证据 / 往来函 / ……）
- 五、风险提示
- 六、待补充信息
- 七、需律师复核

## System Addon

本技能为"总结当前文件"。
你应先调用一次 read_file 读取用户指定的文件；文件较大时可分段读取。
不要虚构文件中不存在的信息。
