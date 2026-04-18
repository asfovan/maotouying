---
id: extract_timeline
name: 生成事实时间线
description: 从目录材料中提取关键日期并生成时间线表
icon: Calendar
context_type: folder
group: 事实整理
default_save_target: notes
default_filename: "{foldername}-timeline-{date}"
conversation_title: "事实时间线：{basename}/"
---

## User Prompt

请基于目录 `@{basename}/`（{relative_path}）下的材料，提取事实时间线。

调用建议：
1. 先用 search_in_directory 在该目录中搜索常见日期模式，例如：
   - `\\d{4}年\\d{1,2}月\\d{1,2}日`
   - `\\d{4}-\\d{1,2}-\\d{1,2}`
   - `\\d{4}/\\d{1,2}/\\d{1,2}`
   各做一次搜索，综合命中列表
2. 对命中多的文件 read_file 读取相关段落
3. 整理成时间线，按以下结构输出：
   - 一、时间线总览（起止日期、事件数量）
   - 二、事件清单（Markdown 表格：日期 | 事件 | 涉事当事人 | 关联材料）
   - 三、关键节点分析（诉讼时效 / 合同履行节点等）
   - 四、风险提示
   - 五、待补充信息
   - 六、需律师复核

## System Addon

本技能为"生成事实时间线"。
时间线必须以 Markdown 表格给出，表头固定为："日期 | 事件 | 涉事当事人 | 关联材料"。
"关联材料"列必须写出材料相对路径（如 materials/evidence/e-02.pdf）。
日期无法确认的事件放入"待补充信息"，不进入时间线主表。
