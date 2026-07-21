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
1. 严格按照系统生成的文件夹执行计划处理材料，文件数量、批次与覆盖范围以执行计划为准
2. 全面模式必须处理全部支持文件，不得自行抽样或限制文件数量；检索模式只精读计划筛选出的相关材料
3. 调用 run_batch_analysis 完成分批读取、逐文件分析和分层归并，不要回退为 list_directory + read_file 抽样
4. 综合后按以下结构输出：
   - 一、目录总体情况（文件数、主要类型、覆盖的时间段）
   - 二、核心内容分类摘要（按材料性质分组说明）
   - 三、跨文件关联点（同一当事人 / 同一事件 / 同一日期的材料线索）
   - 四、风险提示
   - 五、待补充信息
   - 六、需律师复核

## System Addon

本技能为"总结当前文件夹"。
必须遵守系统生成的文件夹执行计划。全面模式不得抽样或遗漏支持文件；检索模式必须明确标记为“相关材料分析”，不得声称完整覆盖。
禁止因文件多而只看文件名凭空总结，必须通过 run_batch_analysis 实际读取并分析计划范围内的材料。
