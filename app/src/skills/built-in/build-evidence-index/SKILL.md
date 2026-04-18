---
id: build_evidence_index
name: 生成证据目录
description: 扫描证据文件夹并生成证据目录表与证据链分析
icon: ListChecks
context_type: folder
group: 证据处理
default_save_target: notes
default_filename: "{foldername}-evidence-index-{date}"
conversation_title: "证据目录：{basename}/"
---

## User Prompt

请基于目录 `@{basename}/`（{relative_path}）下的材料，生成证据目录表。

调用建议：
1. 先用 list_directory 列出目录内所有文件
2. 对每个文件 read_file 读取要点（大文件分段读首段即可），判断证据类型与证明内容
3. 按以下结构输出：
   - 一、证据目录（Markdown 表格：序号 | 证据名称 | 证据类型 | 文件路径 | 证明内容 | 来源/出处）
   - 二、证据整体情况（数量、覆盖的争议焦点）
   - 三、证据链分析（形成完整链条的材料组合）
   - 四、风险提示（证据瑕疵、真实性/合法性/关联性疑点）
   - 五、待补充信息（建议补充的证据）
   - 六、需律师复核

## System Addon

本技能为"生成证据目录"。
证据目录表的"证据类型"列取值限定为：书证 / 物证 / 视听资料 / 电子数据 / 证人证言 / 当事人陈述 / 鉴定意见 / 勘验笔录 / 其他。
"证明内容"列需要基于材料内容归纳，不得复制文件名。
每份材料独立一行；同一材料多页的合并为一行，路径仍指向原文件。
