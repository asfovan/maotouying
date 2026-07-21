# Skills

技能目录分两层：

- `built-in/`：随应用打包的内置技能
- `{userHome}/.zhenguo/skills/`：用户级技能，应用启动后自动扫描；首次新建案件时会自动写入预置示例技能

历史案件目录中的 `{casePath}/.zhenguo/skills/` 不再扫描、展示或迁移，原文件保持不变。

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

加载规则：

- 覆盖优先级固定为 `built-in < user`
- 同 `id` 的后加载技能会覆盖前者，技能卡片会显示来源徽章
- 技能面板右上角提供“重新加载技能”按钮，便于律师在文件系统中增删改 `SKILL.md` 后手动刷新
