# concise-diagram-labels（状态机图节点与连线说明精简）

- 验收 id：`concise-diagram-labels`
- 验收类型：`feature`
- 基线提交：`df76182`（PFK 0.3.0）
- 改动提交：`2ca23cb`（渲染实现，PFK 0.3.1；版本升级 `279eecf`）
- 定义：`state-machine-evidence/acceptance/concise-diagram-labels/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/concise-diagram-labels/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `concise-labels` | 简化渲染：节点 label 与单行 event/guard | 14 | 19 | 10266×1666 | `48ad97fca12fb70a3f6e5d59e85d54c670180f568cf4d9bb47aaa99d3aebff19` | `46f961c17c0795b0ed469a83e33d273419accdc0ac49d1cf6fea7c8cd9bb8f22` |
| `acceptance-pipeline` | 验收渲染、evidence.json、验收页与画廊写入流程 | 12 | 14 | 8282×1716 | `5bda6fcb21960dfe7ad452694302f1d6ec6dabf90842c0ebb828fae6a6fd9bb0` | `c0a8a9de34ed658a3129db7c3362a6b556c72347b0a4957ebe63a4ac63c8b131` |
| `version-031` | 版本升级到 0.3.1 | 5 | 5 | 3856×1382 | `0cb9b4027f949ffcf9efa5ecb272dfa7ae58f89040ae1c7eabe8c7482c9e0d5e` | `3f7d6aa2361c6d8e6017a49a783f89d45b05e417449eea870bd5ac5b5956430a` |

## 文本证据哈希

- `acceptance.yaml`：15159 bytes，SHA-256 `2f15bc0c90eb74c44416eaa8898c9c4f0098be03b129f31b81df61652ff8c530`
- `evidence.json`：3332 bytes，SHA-256 `b0b2f196defed064901c53e95915a2c9e006a33587e453e6bfc5e71d0dc1d630`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/10
- Before（基线 `df76182`，PFK 0.3.0）：
  - `concise-labels`：https://github.com/user-attachments/assets/09649464-e650-4769-9091-96b1091aa4b6
  - `acceptance-pipeline`：https://github.com/user-attachments/assets/80421fc5-5793-422e-ab8c-1f2a01891cd4
  - `version-031`：https://github.com/user-attachments/assets/bdb6a2c0-ba77-4248-ac54-de3b61d5293a
- After（改动 `2ca23cb`，PFK 0.3.1）：
  - `concise-labels`：PNG https://github.com/user-attachments/assets/851c0530-0741-4718-ac7b-66eed4bb3d85 ，SVG https://github.com/user-attachments/assets/2a627ef7-bf15-42d2-b9ac-3a0bbf471eab
  - `acceptance-pipeline`：PNG https://github.com/user-attachments/assets/08fd1034-1cb5-40eb-805c-3e16b018600b ，SVG https://github.com/user-attachments/assets/5bf9dbc1-4ab8-4ef8-91f9-3ccc3df24b5a
  - `version-031`：PNG https://github.com/user-attachments/assets/14e5fb05-00b9-492c-90b1-13f707a8bcc1 ，SVG https://github.com/user-attachments/assets/7deee61b-4820-473c-ae47-aea1fcea99b1

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 `2ca23cb` 的改动：节点固定宽度 212、节点内只显示最多两行 `label`（`NODE_LABEL_UNITS=23`、`NODE_LABEL_LINES=2`，超出截断带省略号），`note` 仅保留在节点 SVG `<title>`；连线图内只显示单行 `event`（`EDGE_EVENT_UNITS=26`）与单行 `[guard]`（`EDGE_GUARD_UNITS=24`），`action` 不画在图内，完整 `event / [guard] / action` 保留在连线 SVG `<title>`。三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；validate 与 render 均以 exit 0 结束。基线 Before 图片由 `@yakuzaryo/project-framework-kit@0.3.0` 对同一 `acceptance.yaml` 渲染得到。PNG/SVG 与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
