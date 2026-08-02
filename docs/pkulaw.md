# 北大法宝 MCP 工具目录

## 文档范围

本文整理猫头鹰当前计划接入的 9 个北大法宝 MCP 服务，共计 10 个工具，包含工具用途、请求参数、建议输入提示和示例请求。

- 工具名、参数名、类型和必填规则来自北大法宝于 2026-08-01 公开的 Swagger 文档。
- “输入提示”是面向猫头鹰界面的建议文案，不是 MCP 协议字段。
- 本文不定义聊天、工作流或自动触发方式。
- 实际接通后，应以服务 `tools/list` 返回的 `inputSchema` 做最终校准。

## 服务总览

| MCP 服务 | 工具 | 核心用途 |
| --- | --- | --- |
| 检索法律法规-关键词 | `get_law_list` | 按标题、正文关键词和法规元数据筛选法规列表 |
| 检索法律法规-语义 | `search_article`、`get_article` | 用自然语言检索法条，或按法规名称和中文条号精确取原文 |
| 检索司法案例-关键词 | `get_case_list` | 按关键词筛选案例并返回判决书深度要素 |
| 检索司法案例-语义 | `search_case` | 用自然语言案情查找相似案例 |
| 案号识别与溯源 | `anhao_recognition` | 从文本中识别案号并验证案件来源 |
| 法条识别与溯源 | `law_recognition` | 从文本中识别法规和法条引用并标准化 |
| 精准查找法条-关键词 | `get_law_item_content` | 按法规名称和阿拉伯数字条号精确取法条 |
| 法宝超链 | `get_linked_content` | 为整段法律文本批量添加北大法宝链接 |
| 修正生成幻觉-法条 | `adjust_provisions` | 校验 AI 生成或引用的法条内容 |

## 1. 检索法律法规-关键词

### `get_law_list` — 关键词检索法规列表

按标题、正文关键词或法规元数据精确匹配北大法宝法规库，返回法规列表及其时效性、效力位阶、发布机关、文号、日期和原文链接。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `lawInput` | object | 是 | 法规检索参数对象 |
| `lawInput.Title` | string | 否 | 标题关键词，与 `Fulltext` 至少填写一个 |
| `lawInput.Fulltext` | string | 否 | 正文关键词，与 `Title` 至少填写一个 |
| `lawInput.StartImplementDate` | string | 否 | 开始施行日期，如 `2024.1.1` |
| `lawInput.EndImplementDate` | string | 否 | 结束施行日期，如 `2026.7.1` |
| `lawInput.Timeliness` | string[] | 否 | 时效性，如 `现行有效`、`废止或失效`、`尚未施行`、`已被修改` |
| `lawInput.Effectiveness` | string[] | 否 | 效力位阶，如 `法律`、`行政法规`、`司法解释`、`部门规章` |

#### 输入提示

通过法规标题或正文关键词查找法规，可按施行日期、时效性和效力位阶进一步筛选。

#### 示例请求

```json
{
  "lawInput": {
    "Title": "数据安全",
    "Fulltext": "个人信息保护",
    "StartImplementDate": "2015.01.01",
    "Timeliness": ["现行有效"],
    "Effectiveness": ["法律", "行政法规"]
  }
}
```

## 2. 检索法律法规-语义

### `search_article` — 自然语言语义检索法条

用自然语言描述案情或法律问题，语义匹配相关法律条文。适用于不知道具体法规名称和条号、希望从案情入手找法的场景。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | string | 是 | 自然语言问题、案情或法律问题 |
| `lib` | string | 否 | 法规库：`中央` 或 `地方` |
| `timeliness` | string | 否 | 时效性，如 `现行有效`、`废止或失效`、`已被修改` |
| `issue_department` | string | 否 | 制定机关全称 |
| `implement_date_start` | string | 否 | 施行日期起点，格式 `YYYY-MM-DD` |
| `implement_date_end` | string | 否 | 施行日期终点，格式 `YYYY-MM-DD` |
| `size` | integer | 否 | 返回结果数量，范围 1～20 |

#### 输入提示

用自然语言或案情直接查找相关法条，无需知道具体法规名称和条号。

#### 示例请求

```json
{
  "text": "夫妻共同财产如何认定与分割？",
  "timeliness": "现行有效",
  "implement_date_start": "2015-01-01",
  "size": 5
}
```

> 注意：官方结构化日期参数是“施行日期”，不是“公布日期”。

### `get_article` — 按法规名称和中文条号精确查询

已知具体法规名称和条号时，直接获取指定法条的权威原文。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | string | 是 | 法规名称，如 `民法典` |
| `number` | string | 是 | 中文法条条号，如 `第二条`、`第五百七十七条` |

#### 输入提示

输入法规名称和中文条号，瞬时调取指定法条权威原文。

#### 示例请求

```json
{
  "title": "民法典",
  "number": "第二条"
}
```

## 3. 检索司法案例-关键词

### `get_case_list` — 关键词检索案例及判决书要素

按标题、正文关键词或其他参数精确匹配北大法宝案例库。单条案例可返回法院查明事实、裁判理由、裁判依据、裁判结果、争议焦点等深度要素。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `caseInput` | object | 是 | 案例检索参数对象 |
| `caseInput.Title` | string | 否 | 标题关键词，与 `Fulltext` 至少填写一个 |
| `caseInput.Fulltext` | string | 否 | 正文关键词，与 `Title` 至少填写一个 |
| `caseInput.CaseGrade` | string[] | 否 | 参照级别，如指导性案例、参考案例、公报案例、普通案例 |
| `caseInput.CaseClassName` | string | 否 | 案件类型名称，如民事一审、首次执行 |
| `caseInput.DocumentAttr` | string[] | 否 | 文书类型，如判决书、裁定书、调解书 |
| `caseInput.Court` | string | 否 | 终审法院，如最高人民法院 |
| `caseInput.StartLastInstanceDate` | string | 否 | 开始审结日期，如 `2025.1.1` |
| `caseInput.EndLastInstanceDate` | string | 否 | 结束审结日期，如 `2026.7.1` |

#### 输入提示

通过案件标题或判决书正文关键词查找案例，支持按法院、文书类型和参照级别筛选。

#### 示例请求

```json
{
  "caseInput": {
    "Title": "房屋租赁合同纠纷",
    "Fulltext": "押金返还",
    "CaseGrade": ["指导性案例", "参考案例"],
    "DocumentAttr": ["判决书"],
    "Court": "最高人民法院"
  }
}
```

## 4. 检索司法案例-语义

### `search_case` — 自然语言语义检索案例

用自然语言描述案情、问题或法律情境，语义匹配北大法宝案例库，返回最相关的案例列表。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | string | 是 | 自然语言案情描述或法律问题 |
| `case_type` | string | 否 | 案件类型，如民事案件、刑事案件、行政案件、执行案件 |
| `doc_type` | string | 否 | 文书类型，如判决书、裁定书、决定书、调解书 |
| `courthouse_name` | string | 否 | 审理法院名称 |
| `courthouse_province` | string | 否 | 审理法院所在省份 |
| `decision_date_start` | string | 否 | 审结日期起点，格式 `YYYY-MM-DD` |
| `decision_date_end` | string | 否 | 审结日期终点，格式 `YYYY-MM-DD` |
| `size` | integer | 否 | 返回结果数量，范围 1～20 |

#### 输入提示

描述案件事实、争议焦点或法律情境，查找裁判思路相近的案例。

#### 示例请求

```json
{
  "text": "房屋租赁合同到期后，房东拒绝退还押金",
  "case_type": "民事案件",
  "doc_type": "判决书",
  "courthouse_province": "北京",
  "size": 5
}
```

## 5. 案号识别与溯源

### `anhao_recognition` — 案号识别和标准化验证

从判决书、法律论文、法律意见或 AI 输出中识别案号，并返回标准化案号、法院、案件标题、裁判日期和来源链接。服务还会返回命中案号在原文中的字符位置，可用于高亮和反幻觉提示。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | string | 是 | 包含可能案号的任意法律文本 |

#### 输入提示

粘贴判决书、法律意见或 AI 回答，识别其中案号并返回标准案号、法院、案件标题和来源链接。

#### 示例请求

```json
{
  "text": "2024年6月18日，钱塘区人民法院作出（2024）浙0114破1-6号之二民事裁定。"
}
```

## 6. 法条识别与溯源

### `law_recognition` — 法规和法条引用识别

从合同、判决书、法律意见或 AI 输出中抽取法规名称和法条引用，对齐北大法宝标准名称，并返回法规内容及来源链接。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | string | 是 | 包含法规名称和法条条号的任意文本 |

#### 输入提示

粘贴合同、判决书、法律意见或 AI 回答，识别法规引用并对齐北大法宝标准名称和来源。

#### 示例请求

```json
{
  "text": "根据《中华人民共和国民法典》第一千二百六十条规定，该法自2021年1月1日起施行，同时废止《中华人民共和国婚姻法》。"
}
```

## 7. 精准查找法条-关键词

### `get_law_item_content` — 按法规名称和数字条号精确查询

按法规名称和阿拉伯数字条号获取单条法条原文，以及时效性、效力位阶、发布机关、文号、实施日期和更新时间等元数据。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | string | 是 | 法规名称，可使用简称，如 `民法典` |
| `tiao_num` | integer | 是 | 阿拉伯数字条号，如 `2`、`264`、`1077` |

#### 输入提示

输入法规名称和阿拉伯数字条号，获取法条原文以及时效性、效力位阶等元数据。

#### 示例请求

```json
{
  "title": "民法典",
  "tiao_num": 1077
}
```

> `tiao_num` 必须是整数，不能传 `"第一千零七十七条"`。需要使用中文条号时，应调用 `get_article`。

## 8. 法宝超链

### `get_linked_content` — 法律文本批量添加超链接

输入一段包含法规名称和条号的文本，返回带 Markdown 超链接的完整文本。法规名称和条号会链接到北大法宝原文及具体条号位置。

#### 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `message` | string | 是 | 需要添加超链接的完整文本 |

#### 输入提示

粘贴含法规名称和条号的文本，自动生成带北大法宝原文链接的 Markdown 内容。

#### 示例请求

```json
{
  "message": "根据《中华人民共和国民法典》第五百零九条和第五百七十七条的规定，当事人应当全面履行合同义务。"
}
```

## 9. 修正生成幻觉-法条

### `adjust_provisions` — AI 法条引用权威性校验

输入用户问题或 AI 回答中引用的法条集合，返回北大法宝权威原文，供 AI 对比并修正编造、遗漏或改写的内容。

#### 顶层参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `userlaw` | object[] | 否 | 用户问题中提到的法规引用集合 |
| `answerlaw` | object[] | 否 | AI 回答中引用的法条集合 |
| `prompt` | string | 否 | 用户原始问题 |

`userlaw` 和 `answerlaw` 至少传一个。三个字段直接位于请求顶层，不要包装在 `param` 对象中。

#### `userlaw` 数组项

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | string | 是 | 法规名称 |
| `article_number` | string | 是 | 法条编号，支持中文或阿拉伯数字 |

#### `answerlaw` 数组项

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | string | 是 | 法规名称 |
| `article_number` | string | 是 | 法条编号 |
| `text` | string | 是 | AI 生成或引用的法条文本，用于与权威原文比较 |

#### 输入提示

提交 AI 回答中引用的法规、条号和生成文本，与北大法宝权威原文进行校验。

#### 示例请求

```json
{
  "userlaw": [
    {
      "title": "中华人民共和国民法典",
      "article_number": "第二条"
    }
  ],
  "answerlaw": [
    {
      "title": "中华人民共和国民法典",
      "article_number": "第二条",
      "text": "民法调整平等主体的自然人、法人和非法人组织之间的人身关系和财产关系。"
    }
  ],
  "prompt": "民法典第二条的规定是什么？"
}
```

## 能力分组建议

| 能力组 | 工具 | 适合的输入界面 |
| --- | --- | --- |
| 法规检索 | `search_article`、`get_law_list` | 自然语言输入或高级筛选表单 |
| 法条精确查询 | `get_article`、`get_law_item_content` | 法规名称和条号表单 |
| 案例检索 | `search_case`、`get_case_list` | 案情输入或高级筛选表单 |
| 引用识别 | `law_recognition`、`anhao_recognition` | 大段文本输入 |
| 文本增强 | `get_linked_content` | 大段文本输入 |
| 引用校验 | `adjust_provisions` | 用户问题和 AI 引用结构 |

## 关键参数差异

### 两种法条精确查询

- `get_article.number` 是字符串，接受中文条号，如 `"第五百七十七条"`。
- `get_law_item_content.tiao_num` 是整数，只接受阿拉伯数字，如 `577`。

### 两种关键词检索

- `get_law_list` 的检索字段必须包装在 `lawInput` 中。
- `get_case_list` 的检索字段必须包装在 `caseInput` 中。

### 两种语义检索

- `search_article` 用自然语言检索法条。
- `search_case` 用自然语言检索案例。
- 两者都以 `text` 为必填字段，高级筛选条件应保持可选。

### 日期字段

- `search_article`：`implement_date_start`、`implement_date_end`，表示施行日期。
- `get_law_list`：`StartImplementDate`、`EndImplementDate`，表示施行日期。
- `search_case`：`decision_date_start`、`decision_date_end`，表示审结日期。
- `get_case_list`：`StartLastInstanceDate`、`EndLastInstanceDate`，表示审结日期。

### 法条校验请求结构

`adjust_provisions` 的 `userlaw`、`answerlaw` 和 `prompt` 必须直接位于请求顶层，不能再包装一层 `param`。
