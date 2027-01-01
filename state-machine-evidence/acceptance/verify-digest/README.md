# verify-digest（v0.4.1）

- 验收 id：`verify-digest`
- 验收类型：`feature`
- 基线提交：`3c45cf9`
- 改动提交：`c23d2a9`
- 定义：`state-machine-evidence/acceptance/verify-digest/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/verify-digest/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG 尺寸 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `output-modes` | 运行输出模式：默认 DigestOutput 缓冲摘要、--verbose、--json 与 --ndjson | 12 | 16 | 6936×2164 | `0fbe1e618f3d579e672333609f49db8b68ce82321bbdb6988752b932106456fc` | 3468×1082 | `99a2f105ada5d864a612c8a596b3cd031cd8d300b5f551594f93a24a499817de` |
| `doctor-digest` | doctor 阶段：配置/feature 前置、x/y 摘要与失败即 inconclusive | 9 | 12 | 4744×2022 | `a3ebdd7dc2c32180d9263d1c12eeeb66d645e27e1957da8115040565e8210d02` | 2372×1011 | `9326d56fec5031f67c2ced40393f45757d17e3025805ab90c4431c388dc8ebe5` |
| `check-outcomes` | check 调度与输出：pass、fail、超时、中断、skip、failFast、阶段摘要与缓冲 | 8 | 13 | 3904×2022 | `597bc6dcb71a90f27b6b31205fe215d83075af23a6a06289ceb8893330054050` | 1952×1011 | `2a958f218f15a32b33ab05d94eec5716d408615f134e7b213ba2f03a048178af` |
| `failure-summary` | failureSummary：错误行选择、ESLint/tsc/npm 规则、位置提取与超长裁剪 | 11 | 13 | 8920×1722 | `870a79183fba752d42916457d2950521b94f271c1d21e940ad2ab8a9caa4131a` | 4460×861 | `18c08efaccd4bb3f356abb6b9d7ed7a3e2697b32b5cda617b120c290fb4c9f47` |
| `run-finalize` | 收尾：artifacts/clean 检查、cleanup、最终 x/y 摘要与 closing flush | 9 | 12 | 7292×1644 | `a9a2cd4a1b0a80ecc44cbab326b0089c9c3a214386101e494607f25a4d31a3ca` | 3646×822 | `d656b53b0a7c5e1a7e3bceb729bd785bb0ce7a5e908ea040e15004400f21cc06` |
| `latest-compat` | 未改动入口：verify doctor、latest 默认/--brief/--json 与退出码 | 8 | 12 | 2716×2222 | `fdd162ab93908fc2744294b100f8c97fa0ad43af7ada673d636bc2eb2d973ce2` | 1358×1111 | `77c268ace5d064c7bc755c560d9304896a8946e6b1e2afe924ae6dbcd067bb88` |

## 文本证据哈希

- `acceptance.yaml`：32827 bytes，SHA-256 `b3eebf95a6b136bc12ff3ce58705bfd5668fe1a13f8be1ff7e2530f96b458f12`
- `evidence.json`：7978 bytes，SHA-256 `3ddfc4e029410f0eaf1fa129e0010b2825b0c00bb606ecc7927f7207026dbc6a`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/15
- 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/15#issuecomment-8281525427

PNG/SVG 不提交进 git，由主 agent 通过 PR 描述/评论附件（`gh pr create/comment --attach` 或网页粘贴）展示；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 `c23d2a9`（含 `0c3aad8`）的改动：PFK verify 默认终端输出改为省 Token 的 x/y 摘要与失败项单行定位。默认的非 `--verbose`/`--json`/`--ndjson` 输出先进入 `DigestOutput` 缓冲，运行结束时按优先级在 4KB 内保留 `manifest:`/`verdict:`/`checks:`/`✘` 收尾行（必保）、`FAIL`/`SKIP`/阶段摘要/诊断行与 `▶`/`doctor:` 进度行，超限时先打印省略提示并逐行裁剪；`▶` 命令默认折叠空白并截断到 80 字符。doctor 通过只打 `doctor: x/y 通过`，失败项折叠单行并阻断为 inconclusive（exit 2）；失败 check 一行 `FAIL <name> — exit N/超时 Ns/被信号中断: <failureSummary> [log: ...]`，`failureSummary` 过滤 npm/Yarn/ESLint/tsc/测试汇总等包装行与 npm code/path/debug log 噪声，优先最后一个带位置错误行，支持栈/Python/panic/ESLint 文件回溯位置与行内位置转尾部，超长位置保留尾部且先脱敏再截断；阶段摘要、artifacts 与运行后工作区检查、最终 `checks: x/y 通过 · A 失败 · B 跳过; artifacts: N` 与 manifest 落盘；`--verbose` 保留逐项 PASS/FAIL 与实时透传，`--json`/`--ndjson` 保持静默与机读结构，`verify doctor` 与 `latest`/`--brief` 保持不变。定义由 subagent 直接读取最终源码、测试与 diff 后绘制，validate 与 render 均以 exit 0 结束；人工审核入口在 PR 附件与当前对话。
