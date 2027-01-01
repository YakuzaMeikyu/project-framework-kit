# state-machine：状态机验收证据

用一份 YAML 定义状态机，`pfk state-machine` 自动排版并渲染 SVG 与 2× PNG，写出带 SHA-256 的 `evidence.json`、验收详情页与按 kind 分组的静态画廊。状态机是提交 PR、Issue 或回复时给人类审核的验收材料，不是 Agent/SubAgent 的内部审核关卡；工具只渲染和记录证据，不判断验收是否通过，也不自动调用 GitHub API。

Agent 侧流程、subagent 绘制要求与提交约定见内置 skill [`.agents/skills/state-machine-evidence/SKILL.md`](../.agents/skills/state-machine-evidence/SKILL.md)，完整字段契约见其 [references/contract.md](../.agents/skills/state-machine-evidence/references/contract.md)。

## 命令

```bash
pfk state-machine template <feature|issue|pr> [--id <id>]
pfk state-machine validate <acceptance.yaml> [--root <dir>]
pfk state-machine render <acceptance.yaml> [--root <dir>] [--json]
pfk state-machine gallery [--root <dir>]
pfk state-machine view [--port 4389] [--host 127.0.0.1] [--root <dir>]
```

- `template <feature|issue|pr>`：打印一份可校验的最小起始 `acceptance.yaml`，`--id` 默认 `<kind>-demo`；未知模板 exit 2，非法 id exit 1。
- `validate`：只校验，逐条列出字段或图结构问题并 exit 1。
- `render`：校验、渲染并写出 `<machine-id>.svg`、`<machine-id>.png`（2× PNG）、`evidence.json`、`index.html` 与 `acceptance/index.html` 画廊；输入必须位于验收证据根目录内；更改定义后重跑会删除旧的不在当前定义里的状态机图片。
- `render --json`：stdout 只输出一行紧凑 digest，不打印图片明细；字段为：
  `{ acceptance: { kind, id, title }, machines: [{ id, title, states, transitions, initial, terminal }], artifacts: [{ machine, format, path, bytes, sha256, width, height }], evidence: { path, sha256 }, source: { sha256 }, totalBytes }`。非 `--json` 输出不变。
- `gallery`：只重建 `acceptance/index.html`。
- `view`：仅允许绑定 `127.0.0.1`/`localhost`，只接受 GET/HEAD，拒绝越出根目录的路径；画廊是静态快照，不代替人类验收结论。
- 验收证据根目录默认是当前目录的 `state-machine-evidence/acceptance`，可用 `--root <dir>` 或 `PFK_ACCEPTANCE_ROOT` 覆盖；`render` 要求输入位于根目录内。所有命令（`template` 除外）都接受 `--root`。

## 定义、fragments 与模板

一份定义 1–8 个状态机；每个 2–16 个状态、1–40 条迁移、最多 6 条 notes；`initial` 必须存在、所有状态从 `initial` 可达；支持环与自环；未知字段、重复状态/迁移、坏枚举会被拒绝。现有 YAML 兼容，YAML anchors 仍可用。

### fragments（复用片段）

顶层可选 `fragments` 是 id → `{ states?, transitions?, notes? }` 的 map；machine 可选 `fragments: [id]`（最多 8 个）。合并顺序：

- fragment 的 `states` 在机器自有 `states` 之前；
- fragment 的 `transitions` 在机器自有 `transitions` 之前；
- `notes` 为 fragment `notes` 然后机器 `notes`；
- 合并后再做 2–16 states、1–40 transitions、最多 6 notes 的上限与图结构校验；
- 引用未定义片段、重复 state/transition 会被拒绝。

```yaml
schema_version: 1
acceptance:
  kind: feature
  id: my-id
  title: 验收标题
fragments:
  shared-start:
    states:
      - id: draft
        label: 草稿
    transitions:
      - from: draft
        to: done
        event: 提交验收
machines:
  - id: primary-flow
    title: 图示标题
    initial: draft
    fragments: [shared-start]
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

字段要点：`acceptance` 含 `kind`（`issue`/`feature`/`pr`）、`id`（小写字母、数字、连字符）、`title` 与可选 `ref`；machine 含 `id`、`title`、可选 `audience`/`summary`、`direction`（`LR` 默认或 `TB`）、`initial`。state 含 `id`、`label`、可选 `note` 与 `tone`（`neutral`/`info`/`success`/`warning`/`danger`）；transition 含 `from`、`to`、`event`、可选 `guard`/`action`。图内只画状态名与迁移的 `event`/`[guard]`（各单行，过长省略，节点名最多两行）；`note` 与 `action` 保留在 YAML 与 SVG 悬停提示；颜色只是辅助。

实际提交的 `acceptance.yaml` **不得含 YAML 注释**（`pfk lint` 会报）；字段说明写在 Markdown 里。

## 输出与证据

- `<machine-id>.svg` 是矢量原图，`<machine-id>.png` 是 2× PNG；两者由 render 生成在本地验收目录，不提交进 git，通过 PR 描述/评论附件贴给人类审核（`gh pr create/comment --attach` 或网页粘贴，GitHub 托管，合并后仍可查）。
- `evidence.json`：入库文本记录，含验收类型、定义 SHA-256、每张图的 SHA-256 / bytes / 尺寸；无时间戳，重复渲染可复现，用于核对 PR 附件与仓库记录。
- `index.html`：本验收详情页；`acceptance/index.html`：按 kind 分组的静态画廊。HTML 由 render 本地生成用于预览，不提交进 git；仓库已有历史验收页/画廊暂留，新验收以 PR 附件与 README 为入口。
- `README.md`：每个验收目录的简短人工说明，记录场景、基线/改动提交 SHA、图列表与 SHA-256/bytes/尺寸、PR 附件链接与限制；贴完附件后更新链接。
- 图片/HTML 已由 `.gitignore` 忽略；`pfk init` 会为项目补全这些忽略规则。不要把图片重新加入 git；长期独立存档可用 orphan 分支或独立 evidence 仓库，不要放回主分支。
- 站点不读取这些文件，也没有验收菜单或路由；审核入口在 PR 附件与当前对话。
- 渲染 PNG 用 `@resvg/resvg-wasm` 与内嵌字体（Noto Sans CJK SC Regular/Bold 子集 + DejaVu Sans Mono，OFL/DejaVu 许可随 `assets/fonts/` 附带），不依赖系统字体，重复渲染字节一致。字体不在 npm 包内，首次渲染按需下载并校验 SHA-256 缓存，可用 `PFK_FONT_DIR`/`PFK_FONT_BASE_URL`/`PFK_CACHE_DIR` 覆盖。
- 字体子集覆盖 Latin、常用标点、全角符号与 U+4E00–U+9FFF 汉字；超出子集范围的字符（如日文假名、CJK 扩展 A 区、emoji）不会渲染。
- 本仓库自己的验收证据记录见 [acceptance-evidence.md](acceptance-evidence.md)。
