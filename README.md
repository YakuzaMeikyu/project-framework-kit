# project-framework-kit

[![License: MITNA-1.0](https://img.shields.io/badge/license-MITNA--1.0-E11D48)](LICENSE)

把 `git-relay` 内部自用的开发框架——verification、no-comment lint、状态机图示渲染 CLI、配套 `AGENTS.md` 与 skills——整理成一个独立的开发框架，以 **源代码 + 内置 skills + AGENTS.md** 的形态维护，并用一个类似 OpenSpec 的独立可执行 CLI `pfk` 交付。

`pfk` 以两种轻量形态分发：npm 包 `@yakuzaryo/project-framework-kit`（`dist/cli.js` + 内置 skills + 模板，依赖由 npm 安装）与 GitHub Releases 的极小启动器（Linux/macOS 为 POSIX shell，Windows 为 `.cmd`；首次运行通过 npm 安装并缓存对应版本的包后执行，不内置 Node 运行时）。两种形态都提供 `init`、`skills`、`verify`、`lint`、`state-machine`、`evidence` 全部子命令；状态机 PNG 渲染所需字体在缺少本地字体时按需下载并按 SHA-256 校验缓存。

本仓库源码公开，采用 [MITNA-1.0](#许可证) 许可。

## 仓库结构

```
project-framework-kit/
├── AGENTS.md                       本仓库的 Agent 规则（含开发、验证与证据要求）
├── README.md
├── ROADMAP.md                      基于消费方使用情况的路线图（阶段、验收与状态）
├── LICENSE                         MITNA-1.0（MIT + NO ANTHROPIC）许可全文
├── package.json / tsconfig.json
├── src/                            CLI 源代码（TypeScript ESM）
│   ├── cli.ts                      入口：pfk 子命令分发
│   ├── commands/                   init / skills / verify / lint / state-machine / evidence
│   ├── verify/                     verify.config.json 校验 + doctor / run 执行器
│   ├── lint/                       no-comment lint（TS AST / YAML AST / Shell / CSS）
│   ├── state-machine/              状态机 schema、渲染、证据记录、画廊、只读预览
│   ├── evidence/                   真实窗口证据采集：X11 截图、xdotool 步骤、录制、指标、PNG/GIF 编码与进程回收
│   ├── skills/                     内置 skills 安装
│   ├── types/                      内部模块类型声明（x11 / gifenc）
│   └── assets.ts                   读取仓库资源；字体缺失时按需下载、校验并缓存
├── .agents/skills/                 内置 skills（DSH 直接发现；pfk init 生成的唯一来源）
│   ├── verify/SKILL.md
│   ├── no-comment-lint/SKILL.md
│   ├── state-machine-evidence/SKILL.md
│   └── ui-evidence/SKILL.md
├── templates/                      pfk init 与 pfk evidence template 使用的模板
│   ├── AGENTS.md
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── verify.config.json
│   ├── EVIDENCE_README.md          证据 README 模板
│   ├── EVIDENCE_STEPS.json         真实输入/截图步骤模板
│   └── EVIDENCE_SEED.mjs           假数据种子脚本模板
├── assets/fonts/                   状态机 PNG 渲染字体（仓库保留；npm 包不打包，首次渲染按需下载并校验缓存）
├── scripts/
│   ├── build.mjs                   构建 npm 包入口 dist/cli.js（ESM bundle，依赖外置）
│   ├── build-binary.mjs            生成轻量启动器 dist/bin/pfk-<os>-<arch>（Windows 为 .cmd）
│   └── e2e.mjs                     启动器用户流程 e2e（skills / lint / state-machine / verify / evidence）
├── tests/                          单元与集成测试（node:test + tsx）
├── verify.config.json              本仓库自己的验证清单（feature: framework）
├── state-machine-evidence/         本仓库自己的状态机验收证据
└── .github/
    ├── PULL_REQUEST_TEMPLATE.md    PR 内容模板（改动内容、Before/After 与性能指标、验证、证据、剩余限制）
    ├── workflows/ci.yml            check + Linux/macOS/Windows x64/arm64 启动器构建 + main/tag 发布 Release
    └── workflows/publish.yml       tag 校验、测试并发布 npm 包
```

## 安装

### 通过 npm 安装

需要 Node.js ≥ 20.12：

```bash
npm install -g @yakuzaryo/project-framework-kit
pfk --version

npx @yakuzaryo/project-framework-kit --version
```

npm 包 `@yakuzaryo/project-framework-kit` 包含 `dist/cli.js`、内置 skills、模板与声明的 npm 依赖；不再打包 12.7 MB 的状态机字体与平台二进制。首次 `state-machine render` 会把字体下载到缓存目录并校验 SHA-256，可用 `PFK_FONT_DIR` 指向本地字体目录离线使用，或用 `PFK_CACHE_DIR` 指定缓存位置。

### 下载发布启动器

在 [Releases](https://github.com/YakuzaMeikyu/project-framework-kit/releases) 下载对应平台的极小启动器：

| 平台 | 文件 | 来源 |
|---|---|---|
| Linux x64 | `pfk-linux-x64` | GitHub Release 自动构建（ubuntu-latest） |
| Linux arm64 | `pfk-linux-arm64` | GitHub Release 自动构建（ubuntu-24.04-arm） |
| macOS Apple Silicon | `pfk-darwin-arm64` | GitHub Release 自动构建（macos-15） |
| macOS Intel | `pfk-darwin-x64` | GitHub Release 自动构建（macos-15-intel） |
| Windows x64 | `pfk-win-x64.cmd` | GitHub Release 自动构建（windows-latest） |
| Windows arm64 | `pfk-win-arm64.cmd` | GitHub Release 自动构建（windows-11-arm） |

```bash
chmod +x pfk-linux-x64
mv pfk-linux-x64 ~/.local/bin/pfk
pfk --version
```

> 启动器需要目标机器已安装 Node.js ≥ 20.12 与 npm：首次运行会把 `@yakuzaryo/project-framework-kit@<version>` 安装到缓存（默认 `~/.cache/pfk/cli/<version>` 或 `%LOCALAPPDATA%\pfk\cli\<version>`，可用 `PFK_CACHE_DIR` 覆盖），之后直接执行缓存中的 CLI。与 0.3.0 的 Node SEA 二进制（Linux x64 172,558,048 bytes、Windows x64 120,248,136 bytes）相比，启动器为 Linux 1200 bytes、Windows 1233 bytes，下载体积分别缩小约 14.4 万倍与 9.8 万倍。目标清单与运行器映射由 `scripts/binary-targets.mjs` 单点定义。

### 从源码构建

需要 Node.js ≥ 20.12：

```bash
npm ci
npm run build:binary      # 产出 dist/bin/pfk-<os>-<arch> 与 dist/bin/pfk（Windows 为 .cmd）
dist/bin/pfk --version
```

也可以 `npm run build` 产出压缩后的 ESM bundle `dist/cli.js`，或开发时直接 `npm run dev -- --help`。

## 快速开始（在目标项目中采用）

```bash
cd your-project
pfk init
```

`pfk init` 会：

1. 把 4 个内置 skills 生成到 `your-project/.agents/skills/`（通用 Agent skill 保存目录，DSH/Cursor 等可直接发现）：
   `verify`、`no-comment-lint`、`state-machine-evidence`、`ui-evidence`。
2. 缺少 `AGENTS.md` 时写入框架指引模板；已存在则保留不改。
3. 缺少 `verify.config.json` 时写入空配置骨架；已存在则保留不改。
4. 缺少 `.github/PULL_REQUEST_TEMPLATE.md` 时写入 PR 内容模板；已存在则保留不改。
5. 把 `.task/`、`.task/cache/` 与状态机/UI 证据图片/HTML 的忽略规则补进 `.gitignore`（已有内容保留、已有规则不重复；`--no-evidence-ignore` 跳过全部证据忽略规则）。
6. 已有 `package.json` 时，缺省补上 `verify`、`lint`、`state-machine` 三个 npm scripts（`pfk verify`、`pfk lint`、`pfk state-machine`）；已有同名脚本不覆盖。

`pfk init` 幂等：重复运行只报告未变化；已存在的 skill 文件内容不同时默认报冲突并 exit 1，用 `--force` 覆盖。只可选装部分内置 skill：`pfk init --skill verify --skill no-comment-lint`。

接下来在 `verify.config.json` 中写入 feature 的 finish condition、检查和证据声明，然后：

```bash
pfk verify doctor
pfk verify run --feature <name>
```

## 命令总览

| 命令 | 作用 |
|---|---|
| `pfk init [path]` | 生成内置 skills + `AGENTS.md` + `verify.config.json` 骨架 + PR 模板 + `.gitignore` 证据忽略规则，并补 npm scripts |
| `pfk skills list [--json]` | 列出内置 skills 及其描述 |
| `pfk skills print <name>` | 输出某个内置 skill 的 `SKILL.md` |
| `pfk skills install [path] [--skill <name>]... [--force]` | 只生成内置 skills 到 `<path>/.agents/skills/` |
| `pfk verify doctor [--json] [--no-lint] [--root <dir>]` | 检查 Node、git、工作树根目录、配置、no-comment lint、工作区干净；`--no-lint` 或配置 `doctor.lint=false` 跳过 lint |
| `pfk verify run --feature <name> [--note <text>] [--cache\|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--root <dir>]` | doctor → 按 needs DAG/group/maxParallel 执行 checks → stageReports → 收集 artifacts → 复检工作区 → 写 manifest / summary / latest / decisions；`--cache` 内容寻址缓存 pass，`--reuse` 复用源树与配置未变的既有 pass，cached 结果需 `--allow-cached` 才能作为 pass |
| `pfk verify run --all [--note <text>] [--cache\|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--root <dir>]` | 依次运行全部 feature；`--json` 输出 manifest 数组 |
| `pfk verify run --changed [--base <ref>] [--head <ref>] [--dry-run] [--cache\|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--root <dir>]` | 按 `paths` 映射选择受改动影响的 feature（未匹配路径回退全部）；`--dry-run` 只打印选择结果 |
| `pfk verify plan [--changed] [--base <ref>] [--head <ref>] [--check] [--json] [--root <dir>]` | 输出 feature 选择计划、`config_sha256`/`source_tree_sha`、未映射 feature 与相对最近 manifest 的配置漂移；`--check` 在漂移或映射缺口/未匹配路径时 exit 1 |
| `pfk verify list [--json] [--root <dir>]` | 列出 feature 与 finish condition |
| `pfk verify latest [--brief] [--json] [--root <dir>]` | 查看最近一次运行的 manifest、verdict 与 checks |
| `pfk lint [path] [--json]` | 扫描禁止注释规则；命中 exit 1 |
| `pfk state-machine validate <file> [--root <dir>]` | 校验状态机定义 |
| `pfk state-machine render <file> [--root <dir>]` | 校验并渲染 SVG、2× PNG、`evidence.json`、验收页与静态画廊 |
| `pfk state-machine gallery [--root <dir>]` | 只重建 `acceptance/index.html` |
| `pfk state-machine view [--port 4389] [--host 127.0.0.1] [--root <dir>]` | 仅回环地址的只读预览（只能 GET/HEAD） |
| `pfk evidence doctor [--json]` | 检查真实窗口证据采集环境（Chrome/Chromium、Xvfb、xdotool、X11 socket 目录） |
| `pfk evidence start --url <url> --dir <dir> ...` | 分配 display、创建任务专属 profile，启动非 headless Chrome `--app` 窗口并写 `session.json` |
| `pfk evidence shot <session.json> <out.png> [--crop x,y,w,h]` | 用 X11 `XGetImage` 截取真实窗口并输出尺寸、字节数与 SHA-256 |
| `pfk evidence act <session.json> <steps.json>` | 用 xdotool 执行真实鼠标/键盘/滚动/等待与截图步骤 |
| `pfk evidence record <session.json> --out <dir> --duration <s> [--fps 25] [--steps <file>]` | 按 `at` 调度真实操作并连续采样帧，写 `frames.json` 与 `metrics.json` |
| `pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128]` | 在本地把已保存帧编码为 GIF（可按 trigger/时间/裁剪选段） |
| `pfk evidence metrics <frames-dir> [--trigger <s>] [--long-frame-ms 50] [--out <json>]` | 计算帧率、帧间隔、长帧、触发到首变/稳定等动画性能指标 JSON |
| `pfk evidence stop <session.json>` | 回收本会话启动的 Chrome 与 Xvfb，确认无残留进程 |
| `pfk evidence template <readme\|steps\|seed>` | 输出证据 README、步骤或种子数据模板 |
| `pfk evidence port [--host 127.0.0.1] [--json]` | 分配空闲本地 TCP 端口 |
| `pfk version [--json]` | 输出版本 |

退出码约定：`0` 成功 / pass；`1` 发现注释、校验失败、检查失败或缺少证据；`2` 用法错误、配置非法或 verify inconclusive。

## 内置 skills 生成

- 内置 skills 的唯一来源是本仓库的 `.agents/skills/`；`pfk init` 与 `pfk skills install` 只是把它们原样生成到目标项目的 `.agents/skills/`，**不支持也不生成用户自定义 skill**。
- 目标目录固定为 `<target>/.agents/skills/<skill-name>/`（通用的项目级 skill 保存目录）。DSH 在项目根下会自动发现 `.agents/skills/*/SKILL.md`。
- 内置 skills 与模板随 npm 包发布，启动器首次运行会安装并缓存该包；修改内置 skills 或模板后必须重新 `npm run build`（`npm run build:binary` 也会重建 bundle）并重跑 `verify`。
- `--force` 覆盖内容不同的已有 skill 文件；内容相同的文件永远是「未变化」。

## PR 模板与内容规范

`pfk init` 在目标项目缺少 `.github/PULL_REQUEST_TEMPLATE.md` 时写入 PR 模板（已存在则保留），本仓库自身也使用同一模板 `.github/PULL_REQUEST_TEMPLATE.md`：

- **改动内容**：保留原有改动内容（改了什么、影响范围与关键实现）；不要写改动效果的文字描述。
- **Before / After 与性能指标**：UI 改动直接给出真实应用的 Before/After 对比图片（通过 PR 附件上传，不提交进 git；`docs/evidence/<evidence-id>/README.md` 记录元数据、SHA-256 与附件链接）；动画/动效更新另附 Before/After GIF 并列出动画性能指标（如帧率、帧耗时、动画耗时/完成时间）；无 UI 改动可删除该节。
- **验证**：实际运行的命令与结果、verify manifest 路径与 verdict、CI 状态。
- **证据**：状态机证据（GUI 样式与动画效果更新不需要）的 PNG/SVG 贴 PR 附件（不提交进 git），写明 `acceptance.yaml`、`evidence.json`、`README.md` 路径与 SHA-256；其他验收证据路径/链接；**剩余限制**记录未覆盖场景或缺失证据。

不修改 superagent 的全局提示词或配置；PR 内容规范随框架的 PR 模板、内置 skills 与 `AGENTS.md` 模板一起下发到目标项目。

## ui-evidence：UI 改动证据、动画性能与 PR 内容

`ui-evidence` 把 UI 改动的验收证据与 PR 内容固化为框架要求：所有 UI 改动都要求真实应用的 Before/After 截图，只有涉及动效或动画反馈的改动才要求 GIF 与动画性能指标；GUI 样式与动画效果更新不需要状态机证据；PR 保留原有改动内容，不写改动效果的文字描述，直接给出 Before/After 对比与性能指标：

- **硬性要求**：涉及 UI 的改动在 PR 中必须附真实应用的 Before 与 After 截图（同一场景、视口、主题，标明基线提交与改动提交）。仅当改动涉及动效或动画反馈（动画、过渡、加载态/骨架屏动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等）时，才必须附 Before 与 After GIF 及 Before/After 动画性能指标（如帧率、帧耗时、动画耗时/完成时间、掉帧或长帧，注明采集与测量方式）；纯静态 UI 改动（布局、样式、文案、图标、静态图表等）不需要 GIF，只需截图。用真实浏览器/应用窗口与真实输入操作，不使用 Playwright / Puppeteer / Selenium / CDP 或 headless 截图替代；采集结束立即回收本次启动的 Chrome/Chromium 与 Xvfb。GUI 样式与动画效果更新不需要状态机证据。
- **为什么 GIF 不需要很多 token**：成本取决于帧是否进入模型上下文。逐帧截图送模型时，每一帧都是一次图片输入和一次工具往返，一段 6–11 秒、20–25fps 的 GIF 有约 86–131 帧，会快速累积到数万甚至数十万 token。而本地采集、本地拼装时，帧只写入本地磁盘：在一次实际验证中，8 个 4–11.5 秒、480–600px 宽的 GIF（86–131 帧/个）由 Python 直接读取 X11 窗口像素并用 Pillow 本地量化拼装，模型只查看少量汇总联系表与元数据，逐帧图片从未进入模型上下文。
- **要求做法**：需要 GIF 时，真实窗口像素 → 本地帧序列 → 本地编码 GIF；采集命令只输出一行摘要（路径、尺寸、帧数、时长、字节数）；模型自检最多查看一张本地拼好的联系表或最终 GIF 元数据；交付时直接附最终 GIF 文件/链接，而不是帧序列。
- **证据不入 git、贴 PR 附件**：Before/After 截图与 GIF 不提交进 git，改为通过 PR 描述/评论附件上传（`gh pr create/comment --attach` 或网页粘贴；GitHub 托管，合并后 PR 记录仍可查）；仓库只保留 `docs/evidence/<evidence-id>/README.md`（场景、基线/改动提交、视口、主题、操作步骤、采集命令、动画性能指标与测量方式、GIF 尺寸/fps/时长/字节、每张图 SHA-256、PR 附件链接与限制）。`docs/evidence` 下的图片/GIF 由 `pfk init` 补进 `.gitignore`；历史已入库证据暂留、迁移另行处理。
- **证据入库与自检清单**：详见 `.agents/skills/ui-evidence/SKILL.md`；`templates/AGENTS.md` 同步写入该要求，`pfk init` 生成到目标项目。
- **内置采集命令**：`pfk evidence` 把真实窗口采集、录制、指标与 GIF 拼装收进 `pfk` CLI（详见下节），`ui-evidence` skill 与 `AGENTS.md` 模板优先指引使用它。

## evidence：真实窗口 UI 证据采集（`pfk evidence`）

`pfk evidence` 把以前散落在各任务临时目录里的前端证据采集脚本收进 `pfk`：在 Linux X11 上启动真实 Xvfb 虚拟屏与非 headless Chrome/Chromium `--app` 窗口，用 xdotool 执行真实输入，用 X11 `XGetImage` 截取窗口像素，在本地生成帧序列、动画性能指标 JSON 与 GIF，并按会话回收本次启动的 Chrome/Xvfb。它不引入 Playwright/Puppeteer/CDP/headless，也不要求 Python、Pillow 或 ffmpeg。

- **前置条件**：Linux X11 环境需要系统安装 Xvfb、xdotool 与 Chrome/Chromium（非 headless）。`pfk evidence doctor` 会检查三者与 `/tmp/.X11-unix`；也可用 `--chrome`/`--xvfb`/`--xdotool` 或 `PFK_CHROME`/`PFK_XVFB`/`PFK_XDOTOOL` 指定可执行文件路径。CI 的 `check` job 会安装 `xvfb` 与 `xdotool`，使用 runner 自带的 Chrome。
- **命令**：见上方「命令总览」中的 `pfk evidence` 条目；`pfk evidence help` 输出用法，`pfk evidence template readme|steps|seed` 输出证据 README、真实输入步骤与种子数据模板（模板随 npm 包发布）。
- **会话模型**：`start` 在 `--dir` 下写 `session.json`（display、Chrome/Xvfb PID、`profile/` 路径、窗口 id/几何、URL 与创建时间）并记录本会话专属 `--user-data-dir=<dir>/profile`；同一目录已有活动会话时拒绝重复启动，启动前清理过期会话；`stop` 只终止本次会话的进程组、该 profile 目录匹配的 Chrome 进程与该 display 匹配的 Xvfb，返回 `ok` 与 `remaining`，`ok=false` 表示仍有残留（exit 1）。
- **真实输入步骤**：步骤文件是数组或 `{ "steps": [...] }`，支持 `move`/`click`/`key`/`type`/`scroll`/`wait`/`shot`，坐标相对窗口左上角；`shot` 可带 `crop: [x,y,w,h]` 与 `out`。`record` 模式用 `at`（秒）调度步骤并连续采样，不接受 `wait` 步骤；GIF 与指标直接从本地帧计算，逐帧图片不进入模型上下文。
- **输出格式**：`shot` 返回 `{ path, width, height, bytes, sha256 }`；`record` 写 `frames/fNNN.png`、`frames.json`、`metrics.json` 并返回帧数/触发时间/指标；`metrics.json` 包含帧数、采样跨度与帧率、平均/最大帧间隔、长帧阈值与数量、触发到首个视觉变化、视觉变化持续、触发到稳定、稳定耗时、top_diffs 与阈值/缩略图参数；`gif` 返回尺寸、帧数、时长、字节数、SHA-256 与起止时间。所有 JSON 命令支持 `--json` 机读输出。
- **工具选型（是否已有好用的现成库）**：调研后采用 npm 包 `x11`（纯 JS 的 X11 协议客户端，可直接 `QueryTree`/`GetGeometry`/`GetImage` 读取真实窗口像素，替代 Python `ctypes` 调 `libX11`）与 `gifenc`（纯 JS 的 GIF 量化/编码器，本地拼装 GIF，替代 Pillow）；二者都作为 npm 依赖随包安装，不需要原生编译。Xvfb、Chrome/Chromium 与 xdotool 仍作为系统前置工具由用户安装（`doctor` 检查），因为它们是真实显示服务、浏览器与真实输入注入工具，不适合打进通用 CLI。被否决的方案：Playwright/Puppeteer/Selenium/CDP/headless（违反真实窗口约束）、Python `ctypes`+Pillow（额外运行时依赖，原先散落脚本的方式）、`ffmpeg -f x11grab`/`scrot`/`xwd`/ImageMagick（额外外部依赖、对统一帧元数据与指标支持弱）、原生输入/截图模块（需要原生编译，增加运行时依赖）。
- **限制**：真实窗口采集目前仅支持 Linux X11；macOS/Windows 仍按 `ui-evidence` skill 使用本机工具采集。`record` 的帧率是目标值，实际帧率/间隔以 `metrics.json` 为准；窗口若被遮挡或页面在采样期间未触发可见变化，指标会如实反映（`changed_frames=0`）。

## verify：验证与证据 manifest

### `verify.config.json`

配置入口在项目根目录，`schemaVersion` 支持 `1` 与 `2`（v2 向后兼容 v1；v1 仍接受 `stageReports`，但 `paths`、`inputs`、check 级 `needs`/`group`、feature 级 `execution`、`doctor` 仅 v2 允许）：

```json
{
  "schemaVersion": 2,
  "doctor": { "lint": true },
  "paths": {
    "ignore": ["docs/**", "README.md"],
    "rules": [{ "pattern": "shared/**", "features": ["flow", "build"] }],
    "baseRefs": ["origin/main", "main"]
  },
  "features": {
    "flow": {
      "description": "主流程",
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "checks": [
        { "name": "构建", "run": "npm run build", "timeoutSeconds": 300, "group": "heavy" },
        { "name": "真实流程", "run": "node scripts/e2e.mjs", "needs": ["构建"], "group": "heavy" },
        { "name": "独立检查", "run": "node scripts/lint.mjs" }
      ],
      "execution": { "maxParallel": 2, "failFast": false },
      "paths": ["src/**", "scripts/**"],
      "inputs": ["src/**", "scripts/**", "package-lock.json"],
      "stageReports": [".task/flow/report.json"],
      "artifacts": ["dist/app.js", ".task/flow/report.json"],
      "env": { "APP_BASE": "http://127.0.0.1:8091" },
      "redact": ["replace-with-secret-literal"],
      "cleanup": "node scripts/cleanup.mjs"
    }
  }
}
```

- `finishCondition`（必填）：可观察、可运行、可判定的完成条件，写入 manifest。
- `checks`（必填，1–100 项）：在仓库根目录用 shell 执行（POSIX `/bin/sh -c`，Windows `cmd.exe /d /s /c`）；`name` 唯一，`timeoutSeconds` 默认 300。默认串行、首个失败即停（`failFast=true`），与旧版行为一致。超时先向检查进程树发送 SIGTERM，宽限期（`PFK_VERIFY_KILL_GRACE_MS`，默认 10000ms）后仍未退出再发送 SIGKILL，并把终止步骤写入检查日志与失败 detail。
- check 级 `needs`（v2，可选）：依赖的其他 check 名称，构成 DAG（拒绝未知名称、自依赖、重复与环）；依赖失败或被跳过时下游写为 `status=skip` 并在 `detail` 标出阻塞依赖。
- check 级 `group`（v2，可选）：同组 check 互斥，不会同时运行；不同组与无组 check 仍可按 `maxParallel` 并发。
- feature 级 `execution`（v2，可选）：`maxParallel`（1–32，默认 1）限制并发 check 数；`failFast`（默认 true）在任一 check 失败后不再启动新的无关 check，`false` 时跑完所有可运行 check，整体 `verdict` 仍由任一失败决定。
- `stageReports`（可选，v1/v2）：声明的报告文件（仓库内相对路径）在 check 结束后读取其 mtime 不早于该 check 开始的报告，兼容 `{ steps: [{ name, status, durationMs, detail }] }` 与 `{ checks: [{ name, ok, durationMs, detail }] }` 两种格式（与 wechat-push 现有 `.task/.../report.json` 兼容）；阶段写入 manifest `checks[].stages`，终端输出 `阶段：x/y 通过；失败阶段：...`。同一报告只归属第一个读取到它的 check。
- `paths`（v2，可选）：`--changed` / `verify plan --changed` 的路径映射。`ignore` 中的路径不触发任何 feature（并参与 `source_tree_sha` 的忽略路径）；`rules[].pattern` 映射到 `features`（必须已声明）；feature 级 `paths` 等价于把该模式映射到该 feature；任一非忽略路径未匹配规则时保守回退为全部 feature；未配置任何映射时同样回退全部。`baseRefs` 为未传 `--base` 时依次尝试的基线（默认 `wechat/main`、`origin/main`、`main`）。通配符语法与 `wechat-push` 的 `ci-path-filter.mjs` 一致（`**`、`*`、`?`）。`verify plan` 同时列出未映射到任何规则（未声明 `paths` 也未被 `paths.rules` 引用）的 feature，`--check` 将其与配置漂移、未匹配路径回退一起作为失败。
- `inputs`（v2，可选）：`--cache` 的声明输入 globs（仓库内相对通配符，与 `paths` 同语法）。缓存 key 与命中原因使用这些 globs 匹配到的受跟踪文件摘要；未声明 `inputs` 时保守使用全部受跟踪文件（排除 `.task/**`）；声明后匹配不到任何文件会跳过缓存并直接运行检查。lockfile 摘要始终额外计入（`package-lock.json`、`pnpm-lock.yaml`、`yarn.lock`、`bun.lockb`、`Cargo.lock` 等）。
- `doctor`（v2，可选）：`lint=false` 时 doctor 与 run 跳过 `no-comment lint` 检查；`--no-lint` 可对单次命令覆盖。
- `artifacts`（可选）：声明必须存在的证据文件或目录（仓库内相对路径）；缺失则 fail 并在 `artifacts` 记录 `{ path, missing: true }`；存在的文件复制到 `.task/evidence/<run-id>/artifacts/<path>`，按 `path`、`sha256`、`bytes`、`size`、`evidence` 写入 manifest（目录展开为其中每个文件）。
- `env`（可选）：追加给 checks 的环境变量。runner 额外注入 `PFK_VERIFY_RUN_ID`、`PFK_VERIFY_FEATURE`、`PFK_VERIFY_ROOT`、`PFK_VERIFY_EVIDENCE_DIR`。
- `redact`（可选）：日志、check detail、错误、阶段名称/明细与 manifest 中出现这些字面量时替换为 `***`。不要把秘密写进配置，检查脚本应自行脱敏。
- `cleanup`（可选）：一次运行结束（pass、fail、超时或收到信号）后执行的 shell 清理钩子，用于释放临时资源；超时由 `PFK_VERIFY_CLEANUP_TIMEOUT_SECONDS` 控制（默认 30s），输出写入 `cleanup.log` 并登记为 artifact；非 0 退出只告警，不改变 verdict。
- `features` 可以为空（`pfk init` 写入的骨架），此时 `run` 会提示需要先写 feature；未知字段在 v1 与 v2 中都拒绝。

`pfk verify doctor` 的检查项：Node ≥ 20.12、`git` 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint（除非跳过）、工作区干净。doctor 失败时 `run` 不执行任何 feature check，直接 `verdict=inconclusive`（exit 2）。

`pfk verify run` 的额外语义：

- 运行结束前重新执行 `git status --porcelain`；检查过程留下未忽略的改动时追加 `工作区干净（运行后）` 失败 check，manifest 不会是 pass（`.task/` 由 `pfk init` 写入 `.gitignore`，证据与日志不会弄脏工作区）。
- manifest 额外记录 `source_tree_sha`（HEAD 树忽略 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md` 与 `paths.ignore` 后的源码指纹）、`config_sha256`（`verify.config.json` 原文摘要）、`cached` 与 `doctor_check_count`；`--cache`/`--reuse` 时记录 `cache`（`mode`/`hit`/`reason`/`key`/`source_manifest`/`source_run_id`/`source_git_sha`/`components`）。
- `run --reuse` 在既有未缓存 pass manifest 的 `source_tree_sha` 与 `config_sha256` 都与当前一致时复用其 feature checks（标 `cached: true`，日志复制进新证据目录并引用来源 manifest）；任一变化则 miss 并真实重跑。
- `run --cache` 以检查定义摘要、feature `env`、平台/架构/Node/`pfk` 版本、`config_sha256`、声明 `inputs`（未声明时为全部受跟踪文件，排除 `.task/**`）与 lockfile 摘要计算内容寻址 key，只在 pass 后写入 `.task/cache/v1/<key>.json`；命中时复用来源 manifest 的 pass checks（`cached: true`）。任一输入变化或来源 manifest/日志/声明 artifact 缺失即 miss 并重跑。
- 命中 cached（`--cache` 或 `--reuse`）但未传 `--allow-cached` 时写 `cached: true`、`verdict: inconclusive`（exit 2）的 manifest；显式 `--allow-cached` 才得到 `verdict: pass`。普通 `run` 不使用缓存，始终真实执行 checks。
- 默认输出省 Token 的 x/y 摘要（`stdout` 总量上限 4KB，在运行结束时按优先级输出：失败/跳过/阶段/artifacts/收尾摘要优先，进度行按剩余预算填充，超出时省略较早进度行并打印省略提示）：`▶ <check>: <命令截断>`，doctor 只输出失败项单行与 `doctor: x/y 通过`，检查通过只计入最终 `checks: x/y 通过 · A 失败 · B 跳过; artifacts: N`（不含 doctor 项，`y` 仅统计已产出结果的 feature checks——`failFast` 或中断时未启动的 check 不记入，含已执行的 artifacts 与运行后工作区检查）；失败项各输出一行 `FAIL <name> — exit N/超时 Ns/被信号中断: <错误行> @ <同错误上下文栈/位置> [log: .task/evidence/...]`（优先最后一个带位置的错误行，过滤 npm/Yarn 包装行与汇总行，位置提取时忽略 URL，ESLint `行:列` 行回溯最近文件路径，超长位置保留尾部；doctor/artifacts/运行后工作区失败在默认摘要中折叠为单行），跳过项输出 `SKIP <name> — <原因>`，阶段摘要仍输出 `阶段：x/y 通过；失败阶段：...`；manifest 的失败 `detail` 仍保留尾部与错误关键字行（最多 800 字符摘要，完整输出在 `checks/*.log`）。`--verbose` 实时透传检查输出并逐项打印 `PASS`/`FAIL` 详情与截断提示（不受 4KB 摘要上限限制）；`--json` 时 stdout 只输出 manifest JSON（`--all`/`--changed` 输出数组）；`--ndjson` 输出逐行 JSON 事件流（`run_start`、`doctor_check`、`check_start`、`check_end`、`run_end`，与 `--json` 互斥）。内存预览保留头尾（`PFK_VERIFY_HEAD_BYTES`/`PFK_VERIFY_TAIL_BYTES`，默认各 2MB），超过时在 detail 与 manifest `checks[]` 的 `truncated`/`omittedBytes` 标注省略字节数。
- 收到 SIGINT/SIGTERM 时终止当前检查的进程树（先 SIGTERM，宽限期后 SIGKILL；Windows 用 `taskkill /T`），执行 `cleanup` 钩子并写入 fail manifest，分别以 130/143 退出；第二次信号立即结束进程。超时同样走 SIGTERM → 宽限期 → SIGKILL，并在日志记录终止过程。
- `pfk verify list` 默认每行 `<feature>\t<finishCondition>`（与 `wechat-push` 原 runner 一致），`--json` 输出 `{ schema_version, features: [{ name, description, finish_condition, checks, execution, paths, stage_reports }] }`。
- `pfk verify latest` 默认输出 run、finish condition 与全部 checks；`--brief` 输出 run、verdict、git_sha、manifest 与 pass/fail/skip 计数及非通过 check 摘要；`--json` 输出 latest 元数据加 checks。

默认终端摘要示例：

```
doctor: 6/6 通过
▶ 真实流程: node scripts/e2e.mjs
FAIL 真实流程 — exit 1: AssertionError: expected ok @ flow.mjs:12:5 [log: .task/evidence/<run-id>/checks/02-real-flow.log]
  阶段：1/2 通过；失败阶段：部署
SKIP 清理 — 依赖未通过: 真实流程
✘ 检查失败: 真实流程
manifest: .task/evidence/<run-id>/manifest.json
verdict: fail (exit 1)
checks: 1/3 通过 · 1 失败 · 1 跳过; artifacts: 4
```

### 一次 `verify run` 写出什么

```
.task/evidence/<run-id>/manifest.json
.task/evidence/<run-id>/summary.md
.task/evidence/<run-id>/doctor.json
.task/evidence/<run-id>/checks/<NN>-<name>.log
.task/evidence/<run-id>/artifacts/<declared-artifact>
.task/verify/latest.json
.task/decisions.tsv
.task/cache/v1/<key>.json   仅 --cache 的 pass 缓存条目
```

`manifest.json`：

```json
{
  "schema_version": 1,
  "run_id": "20261223-015308-framework",
  "git_sha": "<提交 SHA>",
  "source_tree_sha": "<忽略证据/文档路径后的源码树 SHA-256>",
  "config_sha256": "<verify.config.json 原文 SHA-256>",
  "cached": false,
  "doctor_check_count": 6,
  "branch": "agent/example",
  "worktreeClean": true,
  "feature": "framework",
  "command": "pfk verify run --feature framework",
  "finish_condition": "...",
  "note": null,
  "started_at": "...",
  "ended_at": "...",
  "durationMs": 12345,
  "exit_code": 0,
  "verdict": "pass",
  "checks": [
    {
      "name": "build: 构建轻量启动器",
      "status": "pass",
      "detail": "214ms",
      "startedAt": "...",
      "durationMs": 214,
      "exitCode": 0,
      "signal": null,
      "log": ".task/evidence/<run-id>/checks/01-build.log",
      "stages": [{ "name": "编译", "status": "pass", "durationMs": 10, "detail": "" }]
    }
  ],
  "artifacts": [{ "path": "dist/bin/pfk", "sha256": "...", "bytes": 1200, "size": 1200, "evidence": ".task/evidence/<run-id>/artifacts/dist/bin/pfk" }],
  "summary": ".task/evidence/<run-id>/summary.md"
}
```

- 每个 check 的完整 stdout/stderr 日志写在 `checks/` 下并自动登记为 artifacts；manifest 中 check 带 `startedAt`、`durationMs`、`exitCode`、`signal`、`log`、`stages`，并保留 `detail`；依赖失败或跳过（含 failFast 停止前已确定被阻塞的下游）的 check 状态为 `skip`。
- `summary.md` 汇总 run 信息、finish condition、checks 表、阶段结果与 artifacts（与 `wechat-push` 原 `summary.md` 对齐）；终端的阶段汇总与失败阶段可在 manifest `checks[].stages` 中定位。
- 运行结束（以及声明了 `cleanup` 时执行清理钩子之后）会再次检查工作区；未忽略改动会使 `工作区干净（运行后）` check 失败，manifest 不为 pass。
- 收到 SIGINT/SIGTERM 时终止检查进程树并写入 fail manifest，退出码 130/143；manifest 同时保留 `git_sha` 与 `error`。
- `latest.json` 记录最近一次 `run_id`、`feature`、`git_sha`、`manifest`、`summary`、`verdict`、`exit_code` 与 `at`。
- `decisions.tsv` 表头固定为 `run_id	feature	git_sha	verdict	manifest	note`，每次运行自动追加一行。
- 每个 `run` 的 `manifest.git_sha` 必须等于当前提交且工作区干净，才可作为完成证据；没有 `verdict=pass` 的 manifest 不得报完成。
- `run --all` 与 `run --changed` 依次运行选中的 feature，每个 feature 写自己的 manifest 与 latest；任一 feature 失败则整条命令非 0（含 inconclusive 为 2，信号中断为 130/143）。

### 增量计划、缓存与复用（R2）

`pfk verify plan --changed` 与 `pfk verify run --changed` 共用同一份 `paths` 映射与保守回退，本地与 CI 使用同一份 `verify.config.json`。`plan` 输出 `config_sha256`/`source_tree_sha`、未映射 feature 以及相对最近一次 manifest 的配置漂移；`--check` 在配置漂移、存在未映射 feature、存在未匹配路径回退或没有可比较 manifest 时 exit 1：

```bash
pfk verify plan --changed --base origin/main --head HEAD
pfk verify plan --changed --base origin/main --head HEAD --json
pfk verify plan --check
```

`--cache` 是显式 opt-in：缓存仅保存 pass，条目位于 `.task/cache/v1/<key>.json`，manifest 标注 `cached: true`、命中原因与来源 manifest；默认完成门槛会把 cached 结果判为 `inconclusive`，需要显式 `--allow-cached` 才作为 pass。最终交付的完成证据仍应使用不带 `--cache`/`--reuse` 的真实运行得到的非 cached `verdict=pass`。`--reuse` 针对只补 `docs/`、`state-machine-evidence/`、`README.md`、`.task/` 或 `paths.ignore` 路径的提交复用既有未缓存 pass；代码或配置变化必须重跑（`manifest.git_sha` 仍是当前提交，`source_tree_sha` 同时记录源码指纹）。

CI 可持久化 `.task/cache` 而不污染工作区（`.task/cache/` 由 `pfk init` 写入 `.gitignore`）：

```yaml
- uses: actions/cache@v4
  with:
    path: .task/cache
    key: pfk-verify-${{ runner.os }}-${{ hashFiles('package-lock.json', 'verify.config.json') }}
    restore-keys: |
      pfk-verify-${{ runner.os }}-
```

## lint：禁止注释

`pfk lint` 扫描说明「代码、配置、脚本中不得有注释（shebang 除外）」：

- `.ts` / `.tsx` / `.js` / `.jsx` / `.mjs` / `.cjs` / `.mts` / `.cts`：TypeScript AST 的行注释与块注释（TSX/JSX 按对应脚本类型解析，字符串与 JSX 文本中的 `//`、`/*` 不算注释）；
- `.yaml` / `.yml`：YAML 注释；
- `.sh`：`#` 注释（首行 shebang 例外）；
- `.css`：`/* ... */`；
- `Dockerfile`、`.gitignore`、`.dockerignore`：以 `#` 开头的行；
- Markdown 不扫描。

文件清单来自 `git ls-files -z --cached --others --exclude-standard`；不是 git 仓库时回退为遍历目录（跳过 `.git`、`node_modules`、`dist`、`.task`、`build`、`coverage`、`out` 等）。输出格式为 `file:line:column [kind] "sample"`，`--json` 输出 `{ ok, root, scanned, findings[] }`。`pfk verify doctor` 内嵌同一检查。

## state-machine：状态机图示与验收证据

用一份 YAML 定义状态机，工具自动排版并渲染 SVG 与 2× PNG，写出带 SHA-256 的 `evidence.json`、验收详情页与按 kind 分组的静态画廊。

```bash
pfk state-machine validate state-machine-evidence/acceptance/<id>/acceptance.yaml
pfk state-machine render   state-machine-evidence/acceptance/<id>/acceptance.yaml
pfk state-machine view --port 4389
```

- 验收证据根目录默认是当前目录的 `state-machine-evidence/acceptance`，可用 `--root <dir>` 或 `PFK_ACCEPTANCE_ROOT` 覆盖。`render` 要求输入位于根目录内。
- 一份定义 1–8 个状态机；每个 2–16 个状态、1–40 条迁移；`initial` 必须存在、所有状态从 `initial` 可达；支持环与自环；未知字段、重复状态/迁移、坏枚举会被拒绝。
- 输出：`<machine-id>.svg`、`<machine-id>.png`、`evidence.json`（验收类型、定义 SHA-256、每张图 SHA-256 / bytes / 尺寸、无时间戳可复现）、`index.html`（验收详情页）、`acceptance/index.html`（静态画廊）。
- **证据图片不入 git**：`<machine-id>.png`、`<machine-id>.svg`、验收页 `index.html` 与画廊 `acceptance/index.html` 由 render 本地生成用于预览，不提交进 git；仓库只保留 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（记录基线/改动提交、每张图的 SHA-256/bytes/尺寸与 PR 附件链接）。PNG/SVG 通过 PR 描述/评论附件贴给人类审核（`gh pr create/comment --attach` 或网页粘贴），GitHub 托管，合并后记录仍可查。`pfk init` 把图片/HTML 忽略规则补进 `.gitignore`；历史已入库证据暂留、迁移另行处理。
- 渲染 PNG 用 `@resvg/resvg-wasm` 与内嵌字体（Noto Sans CJK SC Regular/Bold 子集 + DejaVu Sans Mono，OFL/DejaVu 许可随 `assets/fonts/` 附带），单字体族覆盖中英文，不依赖系统字体，重复渲染字节一致。
- `view` 只允许绑定 `127.0.0.1` / `localhost`，只接受 GET/HEAD，拒绝越出根目录的路径。
- 完整字段契约与给 subagent 的绘制流程见内置 skill：`.agents/skills/state-machine-evidence/SKILL.md`。

## 本仓库的状态机验收证据

0.2.2 及以前的历史证据按旧规则把 PNG/SVG/HTML 一并入库，仍保留在原目录；0.2.3 起新证据的图片与 HTML 不入 git，改为贴 PR 附件，仓库只保留 `acceptance.yaml`、`evidence.json` 与 `README.md`（含 SHA-256 与附件链接）。历史证据迁移是后续独立工作。

本仓库自己的功能证据由 subagent 读取最终源码、测试与 diff 后使用内置工具绘制并渲染，存于 `state-machine-evidence/acceptance/framework/`（kind=feature，ref=`v0.1.0`）：

- 定义：`state-machine-evidence/acceptance/framework/acceptance.yaml`
- 验收详情页：`state-machine-evidence/acceptance/framework/index.html`
- 静态画廊：`state-machine-evidence/acceptance/index.html`
- 证据记录：`state-machine-evidence/acceptance/framework/evidence.json`（定义与每张图的 SHA-256、bytes、尺寸；重复渲染字节一致）
- 3 张状态机图：
  - `verify-run`（10 状态 / 14 迁移）：`pfk verify run` 从参数解析、doctor、顺序 checks、artifacts 到 manifest / latest / decisions 落盘，覆盖 usage/config 错误、inconclusive、fail、pass。
  - `skills-init`（7 状态 / 11 迁移）：`pfk init` / `pfk skills install` 的内置 skills 生成、幂等、冲突保护与未知 `--skill`。
  - `state-machine-render`（12 状态 / 13 迁移）：`pfk state-machine validate` / `render` 的校验、渲染、证据写入、过期产物清理与坏定义/越界拒绝。

![verify 运行状态机](state-machine-evidence/acceptance/framework/verify-run.png)

![内置 skills 生成状态机](state-machine-evidence/acceptance/framework/skills-init.png)

![状态机渲染状态机](state-machine-evidence/acceptance/framework/state-machine-render.png)

0.2.0 新增的 `ui-evidence` 内置 skill 与 AGENTS 模板 GIF 要求由 subagent 直接读取实现提交 `350a520` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence/`（kind=feature，ref=`v0.2.0`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence/acceptance.yaml`（SHA-256 `1209afe1a23a9a3869a2b099345caea6da7cd612ee1e986334450c20b95bd71c`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence/evidence.json`
- 3 张状态机图：
  - `ui-gif-evidence`（13 状态 / 20 迁移，PNG 4236×5188，SHA-256 `c875e32be733a8f567c112e4467e546c340e9eb2bcf88e924bd8a8d3742fa03d`）：UI 改动 Before/After 真实窗口本地采集、立即回收 Chrome/Xvfb、本地拼装 GIF、自检与证据入库、PR 展示；覆盖逐帧送模型、自动化/headless 替代、回收失败与 README 缺失分支。
  - `skill-delivery`（11 状态 / 18 迁移，PNG 7288×2994，SHA-256 `7695bc5b991d76c64ace40c094e0ed858ce2dd62c0318160bd5b1df305831a17`）：`pfk init` / `pfk skills install` 默认生成 4 个内置 skills（含 `ui-evidence`）、幂等、冲突与 `--force`、未知 skill 与退出码。
  - `gif-requirement-checks`（13 状态 / 21 迁移，PNG 12612×3150，SHA-256 `819f959708a8f3b45ec523ea2004153cdcfabd45a1f4aeb77dcc5e94f62a9dd0`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对 4 个内置 skills 与模板 GIF 要求的断言守卫。

![ui-gif-evidence 状态机](state-machine-evidence/acceptance/ui-evidence/ui-gif-evidence.png)

![skill-delivery 状态机](state-machine-evidence/acceptance/ui-evidence/skill-delivery.png)

![gif-requirement-checks 状态机](state-machine-evidence/acceptance/ui-evidence/gif-requirement-checks.png)

0.2.1 把 `ui-evidence` 的 GIF 要求收窄为仅动效/动画反馈类 UI 改动后，由 subagent 直接读取实现提交 `2259c20` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence-motion-only/`（kind=feature，ref=`v0.2.1`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence-motion-only/acceptance.yaml`（SHA-256 `a9d2d48679941dce1ff09841c59853e8363d5d375ef505d9d2e275010973fea0`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence-motion-only/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence-motion-only/evidence.json`（SHA-256 `c350650d3d099b077cad9f2d81cc2273760f098fdf5c10f0d0d5b4369f6f6929`）
- 静态画廊：`state-machine-evidence/acceptance/index.html`
- 2 张状态机图：
  - `ui-evidence-gif-scope`（15 状态 / 22 迁移，PNG 6356×4764，SHA-256 `89df2520a0966f2a1de5d53253b49bc58569fe0a48e55fa3885500feb40b5d62`；SVG 43358 bytes，SHA-256 `3fe30f034cb4f452a52ea73131664e2a8000269db214ca9bf41e149b6d72e972`）：UI 改动范围判定与采集流程，覆盖无 UI 跳过、纯静态 UI 仅 Before/After 截图、动效或动画反馈才要求 Before/After GIF，以及逐帧送模型、自动化/headless、回收残留、README 缺失等拒绝分支。
  - `motion-only-guards`（15 状态 / 27 迁移，PNG 12620×3696，SHA-256 `e535e178e61a5c4e9d94d77899439bc0aa79b66835a51f2e99a1e85c7864de12`；SVG 52056 bytes，SHA-256 `b5f9ba82295306a903f9583187a7b04c6d39e50ed83f3ecb226e835409925f1f`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对仅动效 GIF 要求、静态改动无需 GIF、旧文案失败与二进制重建的守卫。

![ui-evidence-gif-scope 状态机](state-machine-evidence/acceptance/ui-evidence-motion-only/ui-evidence-gif-scope.png)

![motion-only-guards 状态机](state-machine-evidence/acceptance/ui-evidence-motion-only/motion-only-guards.png)

0.2.2 改了 GUI 样式与动画效果更新的证据与 PR 内容规则（免状态机、Before/After 截图与动画 GIF、动画性能指标、PR 模板与 `pfk init` 模板生成）后，由 subagent 直接读取实现提交 `6df38e1` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence-pr-rules/`（kind=feature，ref=`v0.2.2`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence-pr-rules/acceptance.yaml`（SHA-256 `93de37c1c73be11d88fed05a324a561a5ffa476f7b9237c06e381583b058e9b5`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence-pr-rules/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence-pr-rules/evidence.json`（SHA-256 `3abfeee5cb5368b5dc3a9c841184aaecfc34ad5fe9906ee0e30d7849e6ef23be`）
- 静态画廊：`state-machine-evidence/acceptance/index.html`
- 3 张状态机图：
  - `ui-evidence-pr-flow`（15 状态 / 24 迁移，PNG 5274×5194，SHA-256 `8ce105c6ef12de17fd840ba9618bc2bc2b6cf5f9b6a09fbb37f24b6ee30bc3cd`；SVG 50003 bytes，SHA-256 `914d6da9f86d6904056a63d97db50478d8902348662d1a2e8065a14b1fa8da16`）：UI 证据范围判定与 PR 内容流程，覆盖无 UI 跳过、纯静态 UI 仅 Before/After 截图、动效或动画反馈 UI 要求 GIF 与动画性能指标、GUI 样式与动画效果更新免状态机，以及自动化/headless、逐帧截图送模型、回收残留、效果文字描述或不完整证据等拒绝分支。
  - `init-pr-template`（14 状态 / 19 迁移，PNG 9452×2336，SHA-256 `c74a449ebbd26455bc736c0ed6ed76391af00e1082eb2f653abb96a16d221834`；SVG 35019 bytes，SHA-256 `06926e0925665c7a77290e0c9c386f125c1074e66682d9d5d9d29860ae5d57c1`）：`pfk init` 生成与保留 `.github/PULL_REQUEST_TEMPLATE.md` 的状态流转，覆盖缺失创建与生成 `.github`、已存在保留、`--no-pr-template` 跳过、退出码与冲突分支。
  - `test-e2e-guards`（13 状态 / 23 迁移，PNG 10500×3632，SHA-256 `c18d9af80bc9b6298d929ff59036818e378714f02d5982d3aa9577baf34afaa7`；SVG 47692 bytes，SHA-256 `0868f03dabb61cc41a35f31f82c374de161cbbb6100af6b24d318d6a16ae2281`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对 UI 证据/PR 内容规则、PR 模板逐字节一致、幂等与二进制重建的守卫。

![ui-evidence-pr-flow 状态机](state-machine-evidence/acceptance/ui-evidence-pr-rules/ui-evidence-pr-flow.png)

![init-pr-template 状态机](state-machine-evidence/acceptance/ui-evidence-pr-rules/init-pr-template.png)

![test-e2e-guards 状态机](state-machine-evidence/acceptance/ui-evidence-pr-rules/test-e2e-guards.png)

0.2.3 改了 evidence 存储规则（图片/GIF/HTML 不入 git、改为贴 PR 附件；`pfk init` 补全 `.gitignore` 证据忽略规则；状态机/UI/PR 模板与测试守卫同步）后，由 subagent 直接读取实现提交 `84beb88` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/evidence-not-in-git/`（kind=feature，ref=`v0.2.3`；按新规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/evidence-not-in-git/acceptance.yaml`（SHA-256 `1337caeea3a9a217b5a1d7576baea92ac7bd6f410c85c0a9c040de73ec87f266`）
- 证据记录：`state-machine-evidence/acceptance/evidence-not-in-git/evidence.json`（SHA-256 `2947c54528a915b4075114402299228904c0a8c744d7619ec6f6d651636c34d2`）
- 说明与附件链接：`state-machine-evidence/acceptance/evidence-not-in-git/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #6 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/6#issuecomment-8139295201)
- 3 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `evidence-storage-flow`（10 状态 / 13 迁移，PNG 6322×2894，SHA-256 `aad274fdf4337bdd8244339ff4f675f0e87df448525a99e200bce827f8d302c3`；SVG SHA-256 `9eba0aceb6cd3dc864130dd7c2f056f5af4108ee84239785d4b2e8af46c19945`）：状态机/UI 证据定义、validate/render、贴 PR 附件、README/哈希记录、只提交文本三件套与合并保留；覆盖校验失败、render 拒绝与不合规附件分支。
  - `init-gitignore-outcomes`（8 状态 / 8 迁移，PNG 4236×1976，SHA-256 `d30b65a4cf7fb55b6c2a93db8374cab4b57f15b258b8a9bf99df72f4ce83acf8`；SVG SHA-256 `ed50dfb864f3609f7137e41931402898c51c7c997b4630f42773dae186abe477`）：`pfk init` 按 `--no-evidence-ignore`、`.gitignore` 是否存在与缺失规则流转到 skipped/written/unchanged/updated，保留已有内容且不重复追加。
  - `rules-and-guards`（7 状态 / 9 迁移，PNG 4224×2476，SHA-256 `e5848965508d25b07cfa70cdd27fb6a60c54fd31ff5e1baa244048c6c38c4a42`；SVG SHA-256 `1e0548e023a9a250e0f5c5874aa2b1fbd325bb26ae9d263970b842bf057e8a4c`）：skills、AGENTS 与 PR 模板固化规则，`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对规则文本、模板逐字节一致与二进制重建的守卫。

0.3.0 新增内置 `pfk evidence` 真实窗口证据采集命令（doctor/port/start/shot/act/record/gif/metrics/stop/template，X11 客户端与 GIF 编码器随二进制打包）并同步 `ui-evidence` skill、AGENTS 模板、README、单元测试、e2e、`verify.config.json` 与 CI 后，由 subagent 直接读取实现提交 `beec06e` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/evidence-capture/`（kind=feature，ref=`v0.3.0`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/evidence-capture/acceptance.yaml`（22338 bytes，SHA-256 `8a21edb2c6e883581af67726e6782618c692a22b58de35e0f27c4651047ecd61`）
- 证据记录：`state-machine-evidence/acceptance/evidence-capture/evidence.json`（4013 bytes，SHA-256 `8ea458b0297b255b5cec954919c7d72a042bf077dd5b9eb6df3b3fb84868b303`）
- 说明与附件链接：`state-machine-evidence/acceptance/evidence-capture/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #8 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/8#issuecomment-8172197660)
- 3 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `evidence-session-flow`（16 状态 / 21 迁移，PNG 10408×2726，SHA-256 `770c65adf4a625bd1c5dd3b4323fbd9033f374fa33762fb0ca157044e50b5eef`；SVG SHA-256 `ef754ce6dd23b6a9b1897409e0fa7cc607ce6e2848b46a563810414678c3e463`）：`pfk evidence` 会话生命周期 doctor → start（display/profile、拒绝活动会话、清理过期会话、启动失败回收、写 session.json）→ shot/act（真实输入与截图/裁剪）→ record（at 调度、连续采样、frames.json/metrics.json、无帧/动作失败）→ metrics/gif（选段/裁剪/无帧错误）→ stop（回收成功/残留 exit 1）。
  - `evidence-cli-contract`（12 状态 / 14 迁移，PNG 3176×4110，SHA-256 `0b0a47f72cf457134b57bd17d3af25bbe46a25703aa33ae311f93ce57cc36a4c`；SVG SHA-256 `9e0ec6b36b6b0b5437c2c728aa66180db45a480cb56e2ac682f433c40b85e82c`）：`pfk evidence` 命令分发、参数校验与退出码，template 输出内嵌 README/steps/seed 模板，port 分配空闲端口。
  - `evidence-packaging-guards`（14 状态 / 13 迁移，PNG 9396×2392，SHA-256 `e5f7b7eed30f89eb0a3bf2d2bfb75c642d7733b354d57a40262e54b673f2e9c8`；SVG SHA-256 `c6868a7f88d61269e01ba0f425f7d48b6068de438afd4e98402bf9980cece93d`）：模板、x11 客户端与 gifenc 随二进制内嵌；`ui-evidence` skill/AGENTS 模板要求；单元测试与 scripts/e2e.mjs evidence 真实窗口守卫；verify.config.json 的 checks/artifacts 与 CI 安装 xvfb/xdotool。

0.3.0 将 pfk 以 scoped npm 包 `@yakuzaryo/project-framework-kit`（v0.3.0）发布（`package.json` 清单/publishConfig/prepack、外置依赖的 `dist/cli.js` bundle、`@resvg/resvg-wasm` 解析、`v*` tag 发布工作流、`tests/package.test.mjs` 包清单/打包/无 SEA 运行守卫）后，由 subagent 直接读取实现提交 `4cf7f9b` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/npm-publish/`（kind=feature，ref=`v0.3.0`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/npm-publish/acceptance.yaml`（17751 bytes，SHA-256 `cdf7843ecc19b16f7cfab8b8f180b58873b57c1e2a383bcf39f13a548b8ee46e`）
- 证据记录：`state-machine-evidence/acceptance/npm-publish/evidence.json`（3382 bytes，SHA-256 `68b2d1aeca796b98905b2497175f3c53731594a1723a24b273572c2bc86fa8a8`）
- 说明与附件链接：`state-machine-evidence/acceptance/npm-publish/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #7 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/7#issuecomment-8182849961)
- 3 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `manifest-guard`（10 状态 / 13 迁移，PNG 5250×2686，SHA-256 `26b5a2aa8fa27ddc44d4631e009973c1bc422d141eaf98f73cdc705fb3181a9b`；SVG SHA-256 `89185c33f75b902386f6c43fd030c9b4c8ee244c547f450fa8acadd640f1688a`）：package.json/package-lock.json 与版本同步、发布工作流文本与 README 安装命令守卫，任一项失配即失败。
  - `bundle-pack-runtime`（12 状态 / 16 迁移，PNG 8406×2790，SHA-256 `cbad789ec139ba6387321e827bad79a6b9f173c580d4c919293ea5d6556d7944`；SVG SHA-256 `cfe87bd2bf8f1c21e666235a06295df4694c7e076b738a7d2bb5d1fc139b1e14`）：esbuild 外置依赖构建 `dist/cli.js`、`npm pack --dry-run` 文件清单白名单，以及无 SEA 资源下 version/skills/init/state-machine render 运行与失败分支。
  - `tag-publish-workflow`（11 状态 / 14 迁移，PNG 7290×2594，SHA-256 `156285b22b4efebd7821abf82615eb36edc00f568bc8dd896b243f91be25c05e`；SVG SHA-256 `c400d304f89dab863d75b70630d5b12eb531fab7b038ce029990f42ede95b6e1`）：`v*` tag 校验版本、lint/typecheck/test，npm 已存在同版本跳过，否则 `npm publish --access public --provenance`（NPM_TOKEN 或 Trusted Publishing）。

0.3.1 将 npm 包与发布启动器体积缩小 100 倍以上（npm 包不再打包字体、压缩构建；发布资产改为轻量启动器），由 subagent 直接读取实现提交 `91dca53` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/size-reduction/`（kind=feature，ref=`v0.3.1`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/size-reduction/acceptance.yaml`（29176 bytes，SHA-256 `811031688adb94ea928a294051e1d4759ca63bad8237f8952da7ac43514a8a9e`）
- 证据记录：`state-machine-evidence/acceptance/size-reduction/evidence.json`（5158 bytes，SHA-256 `ff606e516d63eb5eb48c92b8dccfbee24116e9befe77ed3a76f0a20403b8f2ac`）
- 说明与附件链接：`state-machine-evidence/acceptance/size-reduction/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #13 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/13#issuecomment-8279779578)
- 4 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `npm-package-flow`（14 状态 / 18 迁移，PNG 3904×3200，SHA-256 `82b570a4ed7e86520a4c7df3bbd99c82919d19bd9151cb64f7eb254e7c2ac0ec`；SVG SHA-256 `d0bf1d17c549312219795e62b28d8381c1fde849d8f4bbe4419bd68f12894d25`）：压缩构建 `dist/cli.js`、`npm pack` 白名单（不含 `assets/` 字体）与 packed.size ≤ 110,721 bytes 守卫，以及打包清单/体积/构建门/发布失败分支和 publish.yml 自动发布。
  - `font-on-demand`（11 状态 / 16 迁移，PNG 5712×2114，SHA-256 `5509c8690edb18e1b417159370e04a9e4cca0571da04dbef4d17701eb1cce3cb`；SVG SHA-256 `e453a85a24edac27e113819e891826ddd5d4c8cc41a04d5d16fe99540ac04c72`）：`PFK_FONT_DIR`/仓库字体直读、缓存命中与复用、缓存缺失/损坏下载、bytes 与 SHA-256 校验、HTTP/校验/目录缺失失败退出码。
  - `release-launcher`（12 状态 / 16 迁移，PNG 5794×2270，SHA-256 `c4d3670fd0dc20b1b2ef338e112fdd2afae493899bc772578ca674e197dd2949`；SVG SHA-256 `1612a1adc85c4ae828be59a5c69638f34d21f0ea4dd45a212b483a735feddf81`）：`build-binary` 生成 POSIX/.cmd 启动器、本地 fast path/PFK_DEV_CLI、node/npm 缺失与安装失败、目标不匹配与缓存安装执行路径。
  - `ci-release-assets`（12 状态 / 17 迁移，PNG 5794×2300，SHA-256 `420908b8d6004f970889cc8b27cdd0660ea965d964ba5a8e9de4bbd6a3745c`；SVG SHA-256 `194faac0d75a379c5322218fafef589b06cfc899016b10b8f9890a4cef10fa37`）：check→binaries 六目标→产物上传、v* tag 或 push main 解析版本与已存在 Release 跳过、资产缺失/意外/超过 1,202,481 bytes 失败、`gh release create` 成功/并发已存在/失败。

0.4.1 把 `pfk verify` 默认终端输出改为省 Token 的 x/y 摘要与失败项单行错误/位置/日志定位（`DigestOutput` 按 closing/诊断/进度优先级在 4KB 内保留收尾行与失败项、`failureSummary`、doctor 摘要、check 通过/跳过 x/y 计数、失败行 `[log: ...]`、`--verbose` 保留逐项输出、`--json`/`--ndjson` 与 `latest --brief` 不变），由 subagent 直接读取实现提交 `c23d2a9` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/verify-digest/`（kind=feature，ref=`v0.4.1`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/verify-digest/acceptance.yaml`（32827 bytes，SHA-256 `b3eebf95a6b136bc12ff3ce58705bfd5668fe1a13f8be1ff7e2530f96b458f12`）
- 证据记录：`state-machine-evidence/acceptance/verify-digest/evidence.json`（7978 bytes，SHA-256 `3ddfc4e029410f0eaf1fa129e0010b2825b0c00bb606ecc7927f7207026dbc6a`）
- 说明与附件链接：`state-machine-evidence/acceptance/verify-digest/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #15 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/15#issuecomment-8281525427)
- 6 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `output-modes`（12 状态 / 16 迁移，PNG 6936×2164，SHA-256 `0fbe1e618f3d579e672333609f49db8b68ce82321bbdb6988752b932106456fc`；SVG SHA-256 `99a2f105ada5d864a612c8a596b3cd031cd8d300b5f551594f93a24a499817de`）：默认 DigestOutput 缓冲与 4KB 优先级输出、`▶` 截断、`--verbose`、`--json` 与 `--ndjson` 的分支与静默规则。
  - `doctor-digest`（9 状态 / 12 迁移，PNG 4744×2022，SHA-256 `a3ebdd7dc2c32180d9263d1c12eeeb66d645e27e1957da8115040565e8210d02`；SVG SHA-256 `9326d56fec5031f67c2ced40393f45757d17e3025805ab90c4431c388dc8ebe5`）：配置/feature 前置、doctor 全通过摘要、失败项折叠单行与 inconclusive 阻断。
  - `check-outcomes`（8 状态 / 13 迁移，PNG 3904×2022，SHA-256 `597bc6dcb71a90f27b6b31205fe215d83075af23a6a06289ceb8893330054050`；SVG SHA-256 `2a958f218f15a32b33ab05d94eec5716d408615f134e7b213ba2f03a048178af`）：check pass/fail/超时/中断/skip、failFast、阶段摘要与缓冲。
  - `failure-summary`（11 状态 / 13 迁移，PNG 8920×1722，SHA-256 `870a79183fba752d42916457d2950521b94f271c1d21e940ad2ab8a9caa4131a`；SVG SHA-256 `18c08efaccd4bb3f356abb6b9d7ed7a3e2697b32b5cda617b120c290fb4c9f47`）：错误行优先、包装/汇总行与 npm 噪声过滤、ESLint 文件回溯、位置提取、同错误上下文与超长位置尾部裁剪。
  - `run-finalize`（9 状态 / 12 迁移，PNG 7292×1644，SHA-256 `a9a2cd4a1b0a80ecc44cbab326b0089c9c3a214386101e494607f25a4d31a3ca`；SVG SHA-256 `d656b53b0a7c5e1a7e3bceb729bd785bb0ce7a5e908ea040e15004400f21cc06`）：artifacts/clean 检查、cleanup、最终 x/y 摘要与 closing flush。
  - `latest-compat`（8 状态 / 12 迁移，PNG 2716×2222，SHA-256 `fdd162ab93908fc2744294b100f8c97fa0ad43af7ada673d636bc2eb2d973ce2`；SVG SHA-256 `77c268ace5d064c7bc755c560d9304896a8946e6b1e2afe924ae6dbcd067bb88`）：未改动入口 `verify doctor`、`latest` 默认/`--brief`/`--json` 与退出码兼容。

0.5.0 按 ROADMAP R2 增加 `verify plan`（路径映射/指纹/配置漂移）、`--cache` 内容寻址缓存与 `--allow-cached` 门槛、`--reuse` 源码树与配置指纹复用、`init` 忽略 `.task/cache/` 与 CI `actions/cache` 文档后，由 subagent 直接读取实现提交 `d471c7d`（基线 `379eb7a`）的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/verify-r2/`（kind=feature，ref=`d471c7d`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/verify-r2/acceptance.yaml`（37,614 bytes，SHA-256 `d9c989539da4f07460fa147d68e8e17faa08ac2172c446bc26c30812a4e173dc`）
- 证据记录：`state-machine-evidence/acceptance/verify-r2/evidence.json`（6,217 bytes，SHA-256 `703d29e7575d161bddfbfb821cd5ae7a642268a35dd59f9099e4e681eb667302`）
- 说明与附件链接：`state-machine-evidence/acceptance/verify-r2/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #20 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/20#issuecomment-8283312233)
- 4 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `plan-drift`（15 状态 / 17 迁移，PNG 9344×1900 / 835,706 bytes，SHA-256 `8f238c7b4cd1c8271529e86ca3a12b03b616015ec0821359936df2f1b9c4dfe3`；SVG 4672×950 / 27,091 bytes，SHA-256 `94498797c4a57b78473bced6fff7ccd371035082d620aff3288fe4bdedc062cc`）：`verify plan` 非 `--changed`/`--changed` 路径选择、`paths.ignore`、rules 与 feature `paths`、未匹配/无映射回退全部、`config_sha256`/`source_tree_sha`、未映射 feature、最近 manifest 漂移与 `--check`/非法参数退出码。
  - `cache-flow`（16 状态 / 23 迁移，PNG 2618×4778 / 773,841 bytes，SHA-256 `85689c8be103366f348d145d1e6efee78d88030da38e8d93674d3000150a7ec0`；SVG 1309×2389 / 33,279 bytes，SHA-256 `690d366fdce89eea1ab1d2cb1cd40714c25b8ab8b7851b036f39865707283e99`）：`--cache` key 组成、只缓存 pass、命中校验来源 manifest/日志/artifact、cached checks、未 `--allow-cached` 的 inconclusive 与 miss 分支。
  - `reuse-gate`（13 状态 / 17 迁移，PNG 2396×4404 / 652,669 bytes，SHA-256 `a4b31519300f05bbc200ce0fbe3794e35e5bb75408ccd2471399c3751f46a523`；SVG 1198×2202 / 27,080 bytes，SHA-256 `55b5b08ba6af7b940bd692aa884d6a5fb4d597d54b162b388809fa58a57c0f00`）：`--reuse` 匹配未缓存 pass 的源码树与配置指纹、文档/证据改动复用、代码或配置变化重跑、`--allow-cached` 门槛与参数互斥。
  - `init-ci-cache`（15 状态 / 16 迁移，PNG 6472×1884 / 588,300 bytes，SHA-256 `b8f2c08fea13cabaa63bab463cf217490d78ec7e739f52eef4f07a7825a859bd`；SVG 3236×942 / 25,274 bytes，SHA-256 `9207a8bde01ac9f9f1e93baf556ddecccdc3bace28c5c7d06656dbfea62e4d33`）：`pfk init` 追加 `.task/cache/`、保留已有/幂等/`--no-evidence-ignore` 与 CI `actions/cache@v4` 持久化 `.task/cache`。

## 开发本仓库

```bash
npm ci
npm run lint          # 禁止注释检查（= pfk lint）
npm run typecheck     # tsc --noEmit
npm test              # node:test 单元/集成测试（lint / skills / state-machine / verify / evidence / package）
npm run build         # 构建 npm 包入口 dist/cli.js
npm run build:binary  # 轻量启动器（POSIX shell / Windows cmd）
npm run verify -- run --feature framework
```

- 单元/集成测试覆盖：npm 包清单与发布工作流（含发布后版本校验与 `pfk --version` 断言）、npm 打包体积 ≤ 0.3.0 的 1/100、多架构启动器目标清单与 CI 构建/发布矩阵及发布资产完整性/体积上限守卫、打包文件清单（不再打包字体）与内置 bundle 的 init/状态机渲染、字体按需下载/SHA-256 校验/缓存复用与坏响应拒绝、禁止注释扫描覆盖 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts/.yaml/.sh/.css/Dockerfile/.gitignore/.dockerignore` 与 git ignore、内置 skills 校验/安装/冲突保护（含 `ui-evidence`、`state-machine-evidence` 与模板的 UI 证据/PR 内容规则：静态改动只需截图，仅动效/动画反馈改动要求 GIF 与动画性能指标，GUI 样式与动画效果更新不需要状态机证据，证据图片/GIF/HTML 不入 git、改为贴 PR 附件、README 记录链接与 SHA-256）、`templates/PULL_REQUEST_TEMPLATE.md` 与仓库 `.github/PULL_REQUEST_TEMPLATE.md` 逐字节一致、`pfk init` 补全 `.gitignore` 忽略规则（`.task/`、`.task/cache/` 与证据图片/HTML；written/updated/unchanged/skipped）、状态机 schema/图结构/渲染/画廊/只读预览、verify 的 doctor/pass/fail/inconclusive/缺 artifact/超时（含 SIGTERM→SIGKILL 升级）/信号中断进程树清理/cleanup 钩子/运行后工作区干净检查/输出头尾保留与截断标注/失败 detail 尾部错误关键字/脱敏/配置校验（v1 兼容 stageReports、v2 paths/inputs/needs/group/execution/doctor.lint、未知键拒绝/环检测）、DAG 依赖跳过、并发与分组互斥、stageReports 两种报告格式、结构化 manifest 与 summary.md/artifact 复制、list/run --all/--changed/--dry-run/latest --brief/NDJSON/--no-lint、默认 x/y 摘要/失败项单行错误行与位置/日志定位（failureSummary）与默认输出 4KB 上限、R2 的 source_tree_sha/config_sha256 指纹、verify plan --changed 与 --check 配置漂移、--cache 内容寻址缓存（key 含命令/环境/平台/Node/pfk/config/inputs/lockfiles，只缓存 pass，输入/env/lockfile/artifact/来源 manifest 变化 miss，cached 默认拒绝）、--reuse 仅 docs/state-machine-evidence/README 改动复用与源码变化重跑、evidence 的步骤/尺寸/裁剪解析、PNG 编解码与裁剪/缩放/灰度缩略图、帧差与动画性能指标计算、GIF 帧选取/裁剪/编码、工具查找与 display/端口分配、会话进程回收。
- 启动器用户流程由 `verify.config.json` 的 `framework` feature 驱动：`scripts/e2e.mjs` 分别在子进程驱动 `dist/bin/pfk` 的 `init`/`skills`、`lint`、`state-machine`（validate/render/重新渲染一致性/坏定义/越界/`view`）、`verify`（独立 git 仓库里的 pass/fail/inconclusive、`init` 生成 `.task/` 与 `.task/cache/` 忽略后运行结束工作区干净、运行后脏工作区拒绝 pass、尾部错误摘要、默认 x/y 摘要与失败项单行错误/位置/日志定位、`--verbose` 透传、SIGTERM/SIGINT 终止进程树并以 143/130 退出且无残留；v1 消费方配置 `stageReports`、v2 并发/依赖/分组/阶段报告、`verify list`、`run --all`、`run --changed --base/--head/--dry-run` 选择与回退、`verify plan --changed` 与指纹、`--cache` 命中/默认拒绝/miss、`--reuse` docs-only 复用与源码变化重跑、`latest --brief`、`--ndjson` 与默认输出上限）与 `evidence`（真实 Xvfb + 非 headless Chrome + xdotool：doctor、start、shot/裁剪、act 真实输入、record 录制与指标、gif 本地编码、stop 回收无残留）。
- evidence 的 e2e 需要本机具备 Xvfb、xdotool 与 Chrome/Chromium；本地可用 `PFK_XVFB`/`PFK_CHROME`/`PFK_XDOTOOL` 指定，CI 的 `check` job 安装 `xvfb` 与 `xdotool`。
- 完成门槛：提交后运行 `npm run verify -- run --feature framework`，取得 `.task/evidence/<run-id>/manifest.json` 的 `verdict=pass`（`git_sha` 为当前提交、工作区干净）；`manifest.artifacts` 登记构建出的 `dist/bin/pfk`、e2e 渲染与证据采集产物、生成到目标项目的 skill 与摘要文件。

## CI 与发布

`.github/workflows/ci.yml`：

- `check`（ubuntu）：`npm ci` → `lint` → `typecheck` → `test` → `build:binary` → `actions/cache` 持久化 `.task/cache` → 安装 `xvfb`/`xdotool` → `npm run verify -- run --feature framework`；上传验证证据与状态机证据 artifact。
- `binaries`（矩阵：ubuntu-latest → linux-x64、ubuntu-24.04-arm → linux-arm64、macos-15-intel → darwin-x64、macos-15 → darwin-arm64、windows-latest → win-x64、windows-11-arm → win-arm64）：分别在目标平台的原生运行器构建 `pfk-<target>` 启动器，用 `node scripts/smoke-binary.mjs --target <target>` 执行 `--version` 与 `skills list` 冒烟测试并上传 artifact。目标清单与运行器映射由 `scripts/binary-targets.mjs` 单点定义，`tests/binary-targets.test.mjs` 守卫矩阵与文档一致。
- `release`（`v*` tag 或 `push` 到 `main`）：汇总矩阵构建出的 6 个启动器，按 `package.json` 版本解析 `v<version>`（tag 运行时校验 tag 与版本一致）；该版本 GitHub Release 已存在时跳过，否则先运行 `node scripts/check-release-assets.mjs dist/release` 校验资产与目标清单完全一致且每个资产不超过 0.3.0 Windows 二进制 120,248,136 bytes 的 1/100（1,202,481 bytes），再 `gh release create` 创建 `v<version>` tag 与 GitHub Release（如 `v0.3.1`），随后轮询 `npm view <name>@<version> version` 校验 npm 注册表版本与 Release 版本一致（最多 20 次、间隔 15s，最长约 5 分钟；超时或缺失则失败并报“与 Release v<version> 不一致”）。合并带新版本号的 PR 到 `main` 后无需手工打 tag 即可发布 Release。

`.github/workflows/publish.yml`（`push` 到 `main`、`v*` tag 与 `workflow_dispatch`）：

- 从 `package.json` 解析版本；`v*` tag 运行时校验 tag 与版本一致，`workflow_dispatch` 只允许在 `main` 或 tag 上运行；
- 运行 `npm ci`、`npm run lint`、`npm run typecheck`、`npm test`；
- 版本尚未发布到 npm 时执行 `npm publish --access public --provenance` 发布 `@yakuzaryo/project-framework-kit`，npm 上已存在同版本时跳过，便于合并后重跑、tag 重跑或手工发布后补 tag；
- 发布（或跳过）后轮询 npm registry 上该版本存在且等于 `package.json` 版本（最多 30 次、间隔 10s，覆盖 registry 传播延迟），再在临时目录运行 `npx --yes <name>@<version> --version`（最多 3 次、间隔 10s）断言输出为 `pfk <version>`，保证消费方 CI 固定的版本可对齐；
- 发布认证使用 `NPM_TOKEN` secret 或 npm Trusted Publishing（在 npmjs.com 为该包配置 GitHub Actions 受信发布：本仓库与 `publish.yml`）；二者都未配置时 npm 发布失败，需配置后重跑工作流。

手工发布：同步 `package.json`、`src/version.ts` 与 `package-lock.json` 的版本，提交后执行 `npm pack --dry-run` 检查打包文件，再在已认证的 npm 会话中运行 `npm publish --access public --registry=https://registry.npmjs.org`；可用 `npm view @yakuzaryo/project-framework-kit version` 确认。

## 边界与限制

- 0.3.1 起 `pfk` 不再发布 Node SEA 单文件二进制：npm 包打包体积由 0.3.0 的 11,072,161 bytes 降到约 78 KB（约 142 倍；解包体积 12,950,853 → 约 209 KB），字体移出 npm 包并按需下载；GitHub Release 改为启动器（Linux 1200 bytes、Windows 1233 bytes；0.3.0 Linux x64 172,558,048 bytes、Windows x64 120,248,136 bytes，下载体积缩小约 9.8 万至 14.4 万倍）。
- 启动器需要目标机器已安装 Node.js ≥ 20.12 与 npm，且首次运行需要网络从 npm 安装对应版本的包；安装后的包缓存于 `PFK_CACHE_DIR`（默认 `~/.cache/pfk/cli/<version>` 或 `%LOCALAPPDATA%\pfk\cli\<version>`）。当前启动器覆盖 Linux、macOS、Windows 的 x64 与 arm64（`scripts/binary-targets.mjs`）；其他 CPU 架构或操作系统直接使用 npm 包。
- `pfk verify` 要求工作目录是 git 仓库顶层；manifest 用 git SHA 绑定代码，工作区不干净时只能得到 `inconclusive`。
- `--cache` 与 `--reuse` 命中时不会重新执行 checks；manifest 以 `cached: true` 与来源 manifest 标明复用来源，默认 `verdict=inconclusive`（exit 2），只有显式 `--allow-cached` 才给 pass。最终交付完成证据仍应使用不带缓存/复用的真实 pass。缓存 key 覆盖命令定义摘要、feature `env`、平台/架构/Node/`pfk` 版本、`config_sha256`、声明 inputs 与 lockfile，但进程环境变量不在 key 内（需要时写入 feature `env`）；`source_tree_sha` 忽略路径固定包含 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md` 与 `paths.ignore`，其他文档路径需加入 `paths.ignore` 才能享受 `--reuse`。
- 状态机 PNG 使用 Noto Sans CJK SC 子集（Latin、常用标点、全角符号与 U+4E00–U+9FFF 汉字）与 DejaVu Sans Mono；超出子集范围的字符（如日文假名、CJK 扩展 A 区、emoji）不会渲染。字体保留在仓库 `assets/fonts/`，npm 包不再打包；首次渲染在缺少本地字体时从 `v<version>` tag 下载到 `<缓存>/fonts/<version>` 并校验 SHA-256，离线使用可用 `PFK_FONT_DIR` 指向本地字体目录或用 `PFK_CACHE_DIR` 预置缓存；替换字体时同步更新 `src/assets.ts` 的 SHA-256 与 bytes。
- 检查命令通过系统 shell 执行，跨平台脚本需自行兼容（CI 的 `check` 只在 ubuntu 运行 `verify`）。
- 状态机预览只绑定回环地址，不做鉴权；画廊是静态快照，不代替人类验收结论。
- `pfk init` 只在目标已有 `package.json` 时补 npm scripts，不创建 `package.json`；不覆盖已存在的 `AGENTS.md`、`verify.config.json`、`.github/PULL_REQUEST_TEMPLATE.md` 与同名脚本；`.gitignore` 只追加缺失的忽略规则（`.task/` 与证据图片/HTML），保留已有内容（`--no-evidence-ignore` 跳过）。
- 本仓库源码公开，采用 MITNA-1.0（MIT + NO ANTHROPIC）许可；同时以 npm 包 `@yakuzaryo/project-framework-kit` 与 GitHub Releases 的轻量启动器分发。npm 包与启动器都需要 Node.js ≥ 20.12，npm 包依赖由 npm 安装；启动器首次运行还需要 npm 与网络。
- `pfk evidence` 的真实窗口采集仅支持 Linux X11，且依赖系统安装的 Xvfb、Chrome/Chromium 与 xdotool（不会随 npm 包或启动器分发，`pfk evidence doctor` 给出缺失提示与安装建议）；macOS/Windows 仍按 `ui-evidence` skill 使用 `screencapture -V`、`ffmpeg -f avfoundation`/`-f gdigrab` 等本机工具采集并拼装 GIF。
- `pfk evidence` 每次采样与截图都是真实窗口像素与真实输入；它不判断验收是否通过，也不自动创建 PR 或上传附件，证据 README 与附件仍按 `ui-evidence` / `state-machine-evidence` skill 人工审阅流程执行。
- 本次只新建并交付本框架仓库；`git-relay` 仓库本身未改动，它迁移到本框架（用 `pfk` / 内置 skills 替换自带的 `scripts/verify-git-relay.ts`、`scripts/lint-no-comments.mjs`、`state-machine-evidence/`）是后续独立工作。

## 路线图

下一阶段计划、优先级与验收目标见 [`ROADMAP.md`](ROADMAP.md)：基于消费方 `wechat-push` 当前使用情况扫描，按阶段列出 `lint`/`init` 修复、verify 统一与并行、增量复用、Token 预算、CI 配合以及证据治理等事项。路线图只记录计划，不代表当前已实现的能力。

## 参与贡献

欢迎通过 [GitHub Issues](https://github.com/YakuzaMeikyu/project-framework-kit/issues) 反馈问题或提交 Pull Request。提交前请阅读 [`AGENTS.md`](AGENTS.md)，并按仓库要求运行 `npm run lint`、`npm run typecheck`、`npm test` 与 `npm run verify -- run --feature framework`。

## 来源

本框架抽取并泛化自 `YakuzaMeikyu/git-relay` 仓库内部自用的开发设施：

- `scripts/verify-git-relay.ts` + `docs/agent/verification.md` + `docs/agent/verify-git-relay/SKILL.md` → 通用的 `verify.config.json` 驱动验证器与 `verify` skill；
- `scripts/lint-no-comments.mjs` → 通用的 `pfk lint` 与 `no-comment-lint` skill；
- `state-machine-evidence/`（CLI + schema/render/evidence/gallery/view）与 `.agents/skills/state-machine-evidence/SKILL.md` → `pfk state-machine` 与同名内置 skill；
- `AGENTS.md` 中的验证、禁止注释与状态机证据规则 → 本仓库 `AGENTS.md` 与 `templates/AGENTS.md`；
- `AGENTS.md` 中的 UI Before/After 证据规则与真实浏览器/应用窗口采集、Chrome/Xvfb 回收规范 → `ui-evidence` skill 与 `templates/AGENTS.md`，并补充仅动效/动画反馈改动要求本地采集/拼装 GIF 的低 token 要求、动画性能指标、GUI 样式与动画效果更新免状态机、PR 内容模板与「证据图片/GIF 不入 git、改贴 PR 附件、README 记录链接」规则。
- `wechat-push` 开发工具链调研（P1-3：前端证据采集工具入仓）中散落的临时采集脚本（Xvfb/Chrome 启动、xdotool、XGetImage 截图、GIF 拼装、性能采样）→ `pfk evidence` 内置命令、`templates/EVIDENCE_*` 模板，以及 `ui-evidence` skill 中的命令与前置检查说明。

## 许可证

本项目采用 [MIT + NO ANTHROPIC License (MITNA-1.0)](LICENSE)（SPDX：`LicenseRef-MITNA-1.0`）许可：在 MIT 条款基础上排除 Anthropic, PBC 及其关联方，以及通过 Anthropic 模型、服务或工具处理本项目的场景；使用非 Anthropic 工具的个人与组织享有完整的 MIT 式使用、修改、分发与商用权利。该许可不是 OSI 认可的开源许可证，完整条款以 [LICENSE](LICENSE) 为准。`assets/fonts/` 下的字体保留各自附带的许可（OFL / DejaVu）。
