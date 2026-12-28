# evidence-not-in-git（v0.2.3）

- 验收 id：`evidence-not-in-git`
- 验收类型：`feature`
- 基线提交：`4e157da`
- 改动提交：`84beb88`
- 定义：`state-machine-evidence/acceptance/evidence-not-in-git/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/evidence-not-in-git/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `evidence-storage-flow` | 状态机/UI 证据生成、入库存档与 PR 附件流程 | 10 | 13 | 6322×2894 | `aad274fdf4337bdd8244339ff4f675f0e87df448525a99e200bce827f8d302c3` | `9eba0aceb6cd3dc864130dd7c2f056f5af4108ee84239785d4b2e8af46c19945` |
| `init-gitignore-outcomes` | pfk init 补全 .gitignore 证据忽略规则 | 8 | 8 | 4236×1976 | `d30b65a4cf7fb55b6c2a93db8374cab4b57f15b258b8a9bf99df72f4ce83acf8` | `ed50dfb864f3609f7137e41931402898c51c7c997b4630f42773dae186abe477` |
| `rules-and-guards` | 证据规则文本与测试/e2e 守卫 | 7 | 9 | 4224×2476 | `e5848965508d25b07cfa70cdd27fb6a60c54fd31ff5e1baa244048c6c38c4a42` | `1e0548e023a9a250e0f5c5874aa2b1fbd325bb26ae9d263970b842bf057e8a4c` |

## 文本证据哈希

- `acceptance.yaml`：14211 bytes，SHA-256 `1337caeea3a9a217b5a1d7576baea92ac7bd6f410c85c0a9c040de73ec87f266`
- `evidence.json`：3417 bytes，SHA-256 `2947c54528a915b4075114402299228904c0a8c744d7619ec6f6d651636c34d2`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/6
- 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/6#issuecomment-8139295201

PNG/SVG 图片不提交进 git，通过上述 PR 评论附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 84beb88 的改动：证据图片/GIF/HTML 不入 git，改为通过 PR 描述/评论附件展示；仓库只保留 `acceptance.yaml`、`evidence.json` 与 README；`pfk init` 把状态机与 UI 证据忽略规则补进 `.gitignore`（written/updated/unchanged/skipped，`--no-evidence-ignore`）；skills、AGENTS、PR 模板与测试/e2e 守卫同步更新。三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；渲染与校验均以 exit 0 结束。evidence 图片与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
