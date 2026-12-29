# evidence-capture（v0.3.0）

- 验收 id：`evidence-capture`
- 验收类型：`feature`
- 基线提交：`7123323`
- 改动提交：`beec06e`
- 定义：`state-machine-evidence/acceptance/evidence-capture/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/evidence-capture/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG 尺寸 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `evidence-session-flow` | pfk evidence 会话：doctor/start/shot/act/record/metrics/gif/stop | 16 | 21 | 10408×2726 | `770c65adf4a625bd1c5dd3b4323fbd9033f374fa33762fb0ca157044e50b5eef` | 5204×1363 | `ef754ce6dd23b6a9b1897409e0fa7cc607ce6e2848b46a563810414678c3e463` |
| `evidence-cli-contract` | pfk evidence 命令分发、退出码与 template/port | 12 | 14 | 3176×4110 | `0b0a47f72cf457134b57bd17d3af25bbe46a25703aa33ae311f93ce57cc36a4c` | 1588×2055 | `9e0ec6b36b6b0b5437c2c728aa66180db45a480cb56e2ac682f433c40b85e82c` |
| `evidence-packaging-guards` | 证据工具打包、文本规则与验证守卫 | 14 | 13 | 9396×2392 | `e5f7b7eed30f89eb0a3bf2d2bfb75c642d7733b354d57a40262e54b673f2e9c8` | 4698×1196 | `c6868a7f88d61269e01ba0f425f7d48b6068de438afd4e98402bf9980cece93d` |

## 文本证据哈希

- `acceptance.yaml`：22338 bytes，SHA-256 `8a21edb2c6e883581af67726e6782618c692a22b58de35e0f27c4651047ecd61`
- `evidence.json`：4013 bytes，SHA-256 `8ea458b0297b255b5cec954919c7d72a042bf077dd5b9eb6df3b3fb84868b303`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/8
- 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/8#issuecomment-8172197660

PNG/SVG 不提交进 git，由主 agent 通过 PR 描述/评论附件（`gh pr create/comment --attach` 或网页粘贴）展示；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 `beec06e` 的改动：`pfk evidence` 内置于独立二进制，提供 doctor、port、start、shot、act、record、gif、metrics、stop、template；会话使用真实 Xvfb + 非 headless Chrome + xdotool，支持 XGetImage 截图与裁剪、真实输入步骤、按 `at` 调度的连续采样、`frames.json` 与 `metrics.json`、本地 gifenc 编码，并按会话回收 Chrome/Xvfb。ui-evidence skill、AGENTS 模板、README、单元测试、e2e、`verify.config.json` 与 CI 同步更新。

三张图分别覆盖：会话生命周期与 start/record/gif/stop 失败回收及退出码；命令分发、退出码与 template/port；二进制内嵌、文本规则、单元测试、e2e、verify 与 CI 守卫。定义由 subagent 直接读取最终源码、测试与 diff 后绘制，validate 与 render 均以 exit 0 结束；人工审核入口在 PR 附件与当前对话。
