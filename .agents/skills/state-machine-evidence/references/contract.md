# 状态机验收证据详细契约

本文件是 `.agents/skills/state-machine-evidence/SKILL.md` 的详细参考：YAML 字段契约、fragments 复用、模板、CLI 与输出、subagent 绘制与验收流程。只在实际写定义或渲染时读取。

## 验收 YAML 完整契约

定义写在 `<root>/<acceptance-id>/acceptance.yaml`，`<root>` 默认是当前项目下的 `state-machine-evidence/acceptance`，可用 `--root <dir>` 或环境变量 `PFK_ACCEPTANCE_ROOT` 指定。JSON 也接受。

```yaml
schema_version: 1
acceptance:
  kind: issue
  id: my-id
  title: 验收标题
  ref: '#42'
fragments:
  shared-start:
    states:
      - id: draft
        label: 草稿
        note: 节点说明
        tone: neutral
    transitions:
      - from: draft
        to: done
        event: 提交验收
        guard: 证据齐全
        action: 合并归档
    notes:
      - 片段说明
machines:
  - id: primary-flow
    title: 图示标题
    audience: AI 提交者 / 验收者
    summary: 一句说明
    direction: LR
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
    notes:
      - 最多 6 条图下说明
```

### 顶层

- `schema_version`：固定 `1`。
- `acceptance`：`kind`（`issue` = Issue 验收，`feature` = 新功能验收，`pr` = PR 合并前验收）、`id`（小写字母、数字、连字符，同时决定输出目录）、`title`、可选 `ref`。
- `fragments`（可选）：id → `{ states?, transitions?, notes? }` 的 map，用于跨状态机复用公共片段；片段内容与机器字段同构，未知字段会被拒绝。
- `machines`：1–8 个状态机。

### machine

- `id`、`title`、可选 `audience`（≤50）、可选 `summary`（≤360）、`direction`（`LR` 默认或 `TB`）、`initial`（必填且必须是已声明状态）。
- `fragments`（可选）：最多 8 个片段 id。引用的片段按列表顺序把 `states`、`transitions`、`notes` 依次拼接到机器自有内容之前，合并后再校验；引用未定义片段会报错。
- `states`：合并后每图 2–16 个；`id`、`label`、可选 `note`（不画在图内，保留在 YAML 与 SVG 悬停提示）、`tone`（`neutral`/`info`/`success`/`warning`/`danger`）。
- `transitions`：合并后 1–40 条；`from`、`to`、`event`、可选 `guard`（图中显示为单行 `[守卫]`，过长截断）、可选 `action`（不画在图内，保留在 YAML 与 SVG 悬停提示）。
- `notes`：合并后最多 6 条图下说明。
- 所有 `from`/`to`/`initial` 必须指向存在的状态；每个状态必须从 `initial` 可达；支持环与自环；重复状态 id、重复迁移、未知字段、坏枚举会被拒绝。没有出边的状态自动标「终态」，初始态与终态有节点徽标。图内只画状态名与迁移的 `event`/`[guard]`（各单行，过长省略，节点名最多两行）。
- 真正写入 `acceptance.yaml` 时不得带 YAML 注释（`pfk lint` 会报）；字段说明只写在 Markdown 里。

## 模板、校验与渲染

```bash
pfk state-machine template <feature|issue|pr> [--id <id>]
pfk state-machine validate <acceptance.yaml> [--root <dir>]
pfk state-machine render <acceptance.yaml> [--root <dir>] [--json]
pfk state-machine gallery [--root <dir>]
pfk state-machine view [--port 4389] [--host 127.0.0.1] [--root <dir>]
```

- `template`：输出一份可校验的起始 `acceptance.yaml`，`--id` 默认 `<kind>-demo`；输出只含 `schema_version`、`acceptance` 与一张最小状态机（`draft` → `done`），用于快速起步。
- `validate`：只校验，逐条列出字段或图结构问题，失败 exit 1。
- `render`：校验、渲染并写出 `<machine-id>.svg`、`<machine-id>.png`（2× PNG）、`evidence.json`、`index.html` 与 `acceptance/index.html` 画廊；输入必须位于验收证据根目录内；更改定义后重跑，旧的不在当前定义里的状态机图片会自动删除。
- `render --json`：stdout 只输出一行紧凑 digest（不打印图片明细），含 `acceptance { kind, id, title }`、`machines [{ id, title, states, transitions, initial, terminal }]`、`artifacts [{ machine, format, path, bytes, sha256, width, height }]`、`evidence { path, sha256 }`、`source { sha256 }`、`totalBytes`；适合在脚本中取产物路径与哈希，减少输出 token。
- `gallery`：只重建 `acceptance/index.html`。
- `view`：只允许绑定 `127.0.0.1`/`localhost`，只接受 GET/HEAD，拒绝越出根目录的路径；画廊是静态快照，不代替人类验收结论。
- 完整说明见本框架 `docs/state-machine.md`。

## 输出与证据

- `<machine-id>.svg` 是矢量原图，`<machine-id>.png` 是 2× PNG；两者由 render 生成在本地验收目录，不提交进 git，通过 PR 描述/评论附件贴给人类审核（`gh pr create/comment --attach` 或网页粘贴，GitHub 托管，合并后仍可查）。
- `evidence.json`：入库文本记录，含验收类型、定义 SHA-256、每张图的 SHA-256 / bytes / 尺寸；无时间戳，重复渲染可复现，可用于核对 PR 附件与仓库记录；不代替人类作出通过结论。
- `index.html`：本验收详情页；`acceptance/index.html`：按 kind 分组的静态画廊。HTML 由 render 本地生成用于预览，不提交进 git；仓库已有的历史验收页/画廊暂留，新验收以 PR 附件与 README 为入口。
- `README.md`：每个验收目录的简短人工说明，记录验收 id、场景、基线/改动提交 SHA、图列表与 SHA-256/bytes/尺寸、PR 附件链接与限制；贴完附件后更新链接。
- 图片/HTML 已由 `.gitignore` 忽略；`pfk init` 会为项目补全这些忽略规则。不要把图片重新加入 git；需要长期存档时用 orphan 分支或独立 evidence 仓库，不要放回主分支。
- 站点不读取这些文件，也没有验收菜单或路由；审核入口在 PR 附件与当前对话，不在网站。
- 渲染 PNG 用 `@resvg/resvg-wasm` 与内嵌字体（Noto Sans CJK SC Regular/Bold 子集 + DejaVu Sans Mono，OFL/DejaVu 许可随 `assets/fonts/` 附带），单字体族覆盖中英文，不依赖系统字体，重复渲染字节一致。字体不在 npm 包内，首次渲染按需下载并校验 SHA-256 缓存，可用 `PFK_FONT_DIR`/`PFK_FONT_BASE_URL`/`PFK_CACHE_DIR` 覆盖。
- 状态机 PNG 的 Noto Sans CJK SC 子集覆盖 Latin、常用标点、全角符号与 U+4E00–U+9FFF 汉字；超出子集范围的字符（如日文假名、CJK 扩展 A 区、emoji）不会渲染。

## subagent 绘制（必须）

主 agent 不得把状态机当作 Agent 内部审核关卡，也不得先代画再让 subagent 审批。必须用 `subagent` 工具让 subagent 直接读取最终 CodeBase/CodeSpace，并依据实际代码绘制、渲染状态机。subagent 可以直接读取最终代码与上下文（包含源码文件、测试、commit/diff），不是只采信主 agent 的摘要：

- 本次功能或修复相关的最终源码、测试与 `git diff` / 提交上下文
- `.agents/skills/state-machine-evidence/SKILL.md` 的字段契约与 CLI 用法（需要细节时再读本 references）
- 仓库现有状态机定义与验收证据目录边界，避免覆盖无关验收

绘制 subagent 必须直接读代码后写出与最终实现一致的状态、迁移、initial、终态、guard、action、notes，覆盖失败、重试、清理、退出码等真实分支，并运行 validate / render 生成 `acceptance.yaml`、PNG/SVG、`evidence.json`、验收页与画廊；不接入站点菜单或路由。它的交付物是给人类看的状态机与本地生成物，不是给主 agent 的「审核通过」结论，也不把图片/HTML 提交进 git。

主 agent 收到 subagent 交付的状态机后，核对产物已按 CLI 生成：提交 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（哈希与链接），把 PNG/SVG 作为 PR 附件贴给人类审阅；不要把 PNG/SVG/HTML 加入提交。主 agent 不把 subagent 的结论当作人类审核通过，也不再用另一个 subagent 审核已生成的状态机图片。人类审阅后提出修改，再让绘制 subagent 读最终代码重新生成并重新贴附件。

## PR 提交示例

```bash
pfk state-machine validate state-machine-evidence/acceptance/<id>/acceptance.yaml
pfk state-machine render state-machine-evidence/acceptance/<id>/acceptance.yaml
pfk state-machine render state-machine-evidence/acceptance/<id>/acceptance.yaml --json
gh pr comment <pr> --body-file <comment.md> --attach 'state-machine-evidence/acceptance/<id>/<machine-id>.png#<alt>'
```

并在 PR 中写明基线提交与改动提交 SHA、`evidence.json` 中的 SHA-256 以及 `acceptance.yaml` 与 `README.md` 路径；不要只给本地 `127.0.0.1` 链接。
