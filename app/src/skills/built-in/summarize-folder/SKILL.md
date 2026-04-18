---
id: summarize_folder
name: 总结当前文件夹
description: 浏览目录并综合关键文件，生成整体性摘要
icon: FolderSearch
context_type: folder
group: 文档摘要
default_save_target: notes
default_filename: "{foldername}-overview-{date}"
conversation_title: "总结目录：{basename}/"
---

## User Prompt

请总结目录 `@{basename}/`（{relative_path}）下的全部材料。

调用建议：
1. 先用 list_directory 列出目录内所有文件
2. 按文件类型与大小选择至多 8 个关键文件，逐个 read_file 读取（可分段）
3. 综合后按以下结构输出：
   - 一、目录总体情况（文件数、主要类型、覆盖的时间段）
   - 二、核心内容分类摘要（按材料性质分组说明）
   - 三、跨文件关联点（同一当事人 / 同一事件 / 同一日期的材料线索）
   - 四、风险提示
   - 五、待补充信息
   - 六、需律师复核

## System Addon

本技能为"总结当前文件夹"。
若文件超过 8 个，你需要基于文件名、大小、修改时间做挑选，在输出开头说明选择依据与已忽略的文件名单。
禁止因文件多而只看文件名凭空总结，至少挑 3 个关键文件真实 read_file。
