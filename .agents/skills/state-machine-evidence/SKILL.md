---
name: state-machine-evidence
description: "当需要给功能更新或修复（GUI 样式与动画效果更新除外）生成最终代码的状态机验收图并提交给人类审核时使用。由 subagent 直接读取最终 CodeBase/CodeSpace 的源码、测试与 diff 后绘制状态机，运行 pfk state-machine validate/render，把 PNG/SVG 贴到 PR/Issue/回复并把 acceptance.yaml、evidence.json 与 README 入库；evidence 图片与 HTML 不入 git。"
---

# state-machine-evidence：状态机验收证据

用一份 YAML 写状态机，`pfk state-machine` 自动排版并渲染 SVG / 2× PNG，生成带 SHA-256 的 `evidence.json`、验收页与静态画廊。**状态机是给人类看的验收材料，不是给 Agent/SubAgent 的内部审核关卡；不接入站点菜单或路由。**

## 先记住

- 定义写在 `<root>/<acceptance-id>/acceptance.yaml`；`<root>` 默认 `state-machine-evidence/acceptance`，可用 `--root <dir>` 或 `PFK_ACCEPTANCE_ROOT` 指定。
- 证据图片不入 git：`<machine-id>.png`、`<machine-id>.svg`、验收页 `index.html` 与静态画廊 `acceptance/index.html` 不提交；仓库只保留 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（场景、提交、每张图 SHA-256/bytes/尺寸与 PR 附件链接）。图片/HTML 已由 `.gitignore` 忽略，历史证据暂留。
- 交付约定：功能更新或修复（GUI 样式与动画效果更新除外）后，由 subagent 直接读取最终源码、测试与 diff 绘制并渲染；主 agent 提交三件套，把 PNG/SVG 作为 PR 附件贴到 PR 描述或评论（`--attach` 或网页粘贴），附哈希、提交 SHA 与证据路径给人类审核。不要让 subagent 审核主 agent 写好的状态机，不以 subagent 结论代替人类审核，不加站点菜单、路由或配置。
- GUI 样式与动画效果更新不需要状态机证据；PR 保留原有改动内容，不写改动效果的纯文字描述，改为按 `ui-evidence` skill 给 Before/After 对比图片，动画/动效更新另附 Before/After GIF 与动画性能指标。
- 不要手改 SVG、PNG、`evidence.json` 中的哈希或验收页；改定义后重跑 render，README 只写说明与链接。实际提交的 `acceptance.yaml` **不得含 YAML 注释**（`pfk lint` 会报）。工具不判断验收是否通过，也不自动调用 GitHub API。
- 提交前跑 `pfk lint` 并运行 `pfk verify run --feature <name>` 取得 pass manifest；贴完 PR 附件后 worktree 必须保持干净。

## 最短路径

```bash
pfk state-machine template feature --id <acceptance-id> > state-machine-evidence/acceptance/<acceptance-id>/acceptance.yaml
pfk state-machine validate state-machine-evidence/acceptance/<acceptance-id>/acceptance.yaml
pfk state-machine render state-machine-evidence/acceptance/<acceptance-id>/acceptance.yaml
```

1. 选 kind：`issue`/`feature`/`pr`；`template <feature|issue|pr> [--id <id>]` 输出可校验的最小起始 YAML。
2. 写状态机：只保留真实状态、迁移与关键断言；公共状态/迁移放顶层 `fragments`，machine 用 `fragments: [ids]` 复用，合并后再校验，现有 YAML 兼容。`validate` 失败逐条列出问题并退出 1；`render --json` 输出紧凑 digest。
3. **提交审阅**：用 `gh pr comment <pr> --body-file <comment.md> --attach '<acceptance>/<machine-id>.png#<alt>'`（或 `gh pr create --attach`、网页粘贴）把 PNG/SVG 贴到 PR 描述/评论、Issue 或回复，写明基线/改动提交 SHA、`evidence.json` 中的 SHA-256 及 `acceptance.yaml` 与 `README.md` 路径；不要提交 PNG/SVG/HTML，不要只给本地 `127.0.0.1` 链接。
4. 在 `acceptance/<acceptance-id>/README.md` 记录验收 id、图 SHA-256/bytes/尺寸、提交 SHA 与 PR 附件链接。`gallery` 只重建 `acceptance/index.html`；`view [--port 4389] [--host 127.0.0.1]` 仅回环地址只读预览（GET/HEAD）；所有命令都接受 `--root <dir>`。

## subagent 绘制（必须）

主 agent 不得先代画再让 subagent 审批。必须用 `subagent` 工具让 subagent 直接读取最终源码、测试、`git diff`/提交上下文、本 skill 与现有验收目录边界，依据实际代码绘制并覆盖失败、重试、清理、退出码等真实分支，运行 validate / render 生成定义、图片、`evidence.json`、验收页与画廊。它的交付物是给人类看的状态机与本地生成物，不是「审核通过」结论；主 agent 核对产物已按 CLI 生成后提交文本三件套并贴附件，不再用另一个 subagent 审核已生成的图片。人类要求修改时，再让绘制 subagent 读最终代码重新生成并重新贴附件。

## 写定义的契约

```yaml
schema_version: 1
acceptance:
  kind: feature
  id: my-id
  title: 验收标题
fragments:
  shared-draft:
    states:
      - id: draft
        label: 草稿
machines:
  - id: primary-flow
    title: 图示标题
    initial: draft
    fragments: [shared-draft]
    states:
      - id: draft
        label: 草稿
      - id: done
        label: 完成
        tone: success
    transitions:
      - from: draft
        to: done
        event: 提交验收
```

- 1–8 个 `machines`；每图（合并 fragments 后）2–16 个 `states`、1–40 条 `transitions`、最多 6 条 `notes`；每个 machine 最多引用 8 个 `fragments`；片段可含 states/transitions/notes，合并顺序为片段在前、机器自有在后。
- `from`/`to`/`initial` 必须指向存在的状态，每个状态必须从 `initial` 可达；支持环与自环；重复状态 id、重复迁移、未知字段、坏枚举会被拒绝。
- 图内只画状态名与迁移的 `event` / `[guard]`（单行，过长省略）；`note`/`action` 保留在 YAML 与 SVG 悬停提示。完整字段、fragments 合并规则、模板与 `render --json` digest 见 [references/contract.md](references/contract.md)。

## 输出与证据

- `<machine-id>.svg` / `<machine-id>.png`：render 本地生成，不提交进 git；通过 PR 描述/评论附件（`--attach`）贴给人类审核，GitHub 托管，合并后仍可查。
- `evidence.json`（入库，含验收类型、定义 SHA-256、每张图 SHA-256/bytes/尺寸，无时间戳可复现）与 `README.md`（场景、提交 SHA、图哈希与 PR 附件链接）；`index.html`/`acceptance/index.html` 本地预览不入 git，历史验收页暂留。
- 图片/HTML 的 `.gitignore` 规则由 `pfk init` 补全；站点不读取这些文件，也没有验收菜单或路由；更改定义后重跑 `render` 会自动删除旧图。命令与完整契约见 [references/contract.md](references/contract.md) 与本框架 `docs/state-machine.md`。
