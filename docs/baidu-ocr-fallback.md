# 百度 OCR fallback 接入记录

更新时间：2026-07-17

## 接口选择

- 默认：文档解析 `POST /rest/2.0/brain/online/v2/parser/task`，异步轮询并读取 `parse_result_url`。
- 可选：通用文字识别（高精度版）`POST /rest/2.0/ocr/v1/accurate_basic`。
- 可选：办公文档识别 `POST /rest/2.0/ocr/v1/doc_analysis_office`。
- 鉴权：使用百度 OCR 应用的 `API Key + Secret Key` 调用 `POST /oauth/2.0/token`，Access Token 仅在进程内缓存，不落盘。

官方文档：

- <https://cloud.baidu.com/doc/OCR/index.html>
- <https://cloud.baidu.com/doc/OCR/s/Klxag8wiy>
- <https://cloud.baidu.com/doc/OCR/s/1k3h7y3db>
- <https://cloud.baidu.com/doc/OCR/s/ykg9c09ji>
- <https://cloud.baidu.com/doc/OCR/s/dk3h7y5vr>
- <https://ai.baidu.com/ai-doc/REFERENCE/Ck3dwjhhu>
- <https://console.bce.baidu.com/ai-engine/ocr/overview/index>

## 开源候选对比

| 候选 | 上游版本/提交 | 许可证 | 结论 |
| --- | --- | --- | --- |
| `mokurin000/bce-ocr` | `2022.6.23-0` / `903d455a44851f652cd511c5ffe20f7212c8ae50` | MIT | Rust 技术栈匹配，但长期未维护，只覆盖高精度基础接口，并引入与项目现有 `reqwest` 重复的 `ureq`，不采用依赖。 |
| `Baidu-AIP/nodejs-sdk` | `e4d3168f625707bdae0c1e8f07e975a396fad33d` | Apache-2.0 | 官方实现，参考 Access Token 缓存、表单请求和错误处理；运行时不匹配，且未覆盖新的文档解析接口。 |
| `Baidu-AIP/python-sdk` | `2.2.17.0` / `e9add82014dec830a1b84c2b145a9faf40a84fc7` | Apache-2.0 | 官方实现，参考接口参数与返回约定；运行时不匹配且更新较旧，不直接集成。 |

## 本项目改造点

- 基于现有 `reqwest`、`base64`、`serde_json`、`sha2` 做薄适配，不新增 OCR SDK 依赖。
- GLM 仍为主 OCR；仅限流、网络、超时、5xx、响应解析异常或空结果时切百度。
- 百度 AK/SK 复用系统凭据库，配置文件只保存识别模式。
- 文档解析按返回的 `pages[].page_num/text` 映射原 PDF 页；同步接口只重建并提交 GLM 失败页。
- OCR 缓存和 PDF checkpoint 记录实际 backend，兼容旧版 `glm-ocr` 元数据。
