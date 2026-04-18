# Skills

Phase 3 仅启用内置技能，目录分三层预留：

- `built-in/`：随应用打包的内置技能，当前唯一启用来源
- `{userHome}/.zhenguo/skills/`：用户级技能，Phase 4 开始扫描
- `{casePath}/.zhenguo/skills/`：案件级技能，Phase 4 开始扫描

每个技能目录以 `SKILL.md` 为唯一技能定义源，结构如下：

```md
---
id: summarize_file
name: 总结当前文件
description: 基于选中文件生成结构化摘要
icon: FileText
context_type: file
group: 文档摘要
default_save_target: notes
default_filename: "{filestem}-summary-{date}"
conversation_title: "总结文件：{basename}"
---

## User Prompt

请总结 `@{basename}`（{relative_path}）。

## System Addon

本技能为"总结当前文件"。
```

Phase 3 的 `scripts/` 目录仅保留结构占位，不扫描、不执行。
