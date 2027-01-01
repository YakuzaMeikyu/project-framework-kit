# project-framework-kit

[![License: MITNA-1.0](https://img.shields.io/badge/license-MITNA--1.0-E11D48)](LICENSE)

把 `git-relay` 内部自用的开发框架——verification、no-comment lint、状态机验收图示、UI 证据采集、配套 `AGENTS.md` 与 skills——整理成一个独立的开发框架，以 **源代码 + 内置 skills + AGENTS.md** 的形态维护，并用独立可执行 CLI `pfk` 交付。

`pfk` 有两种轻量分发形态：npm 包 `@yakuzaryo/project-framework-kit`（`dist/cli.js` + 内置 skills + 模板，依赖由 npm 安装）与 GitHub Releases 的极小启动器（POSIX shell / Windows `.cmd`，首次运行通过 npm 安装并缓存对应版本）。源码公开，采用 [MITNA-1.0](LICENSE) 许可。

## 仓库结构

```
project-framework-kit/
├── AGENTS.md                       本仓库 Agent 规则（开发、验证、证据要求）
├── README.md
├── ROADMAP.md                      路线图（阶段、验收与状态）
├── LICENSE
├── package.json / tsconfig.json
├── docs/                           详细文档：verify / evidence / state-machine / acceptance-evidence / development
├── src/                            CLI 源码（TypeScript ESM）
│   ├── commands/                   init / skills / verify / lint / state-machine / evidence / context
│   ├── verify/                     verify.config.json 校验、doctor、run、manifest、prune
│   ├── lint/                       no-comment lint（TS AST / YAML AST / Shell / CSS）
│   ├── state-machine/              schema、fragments、渲染、证据记录、画廊、只读预览
│   ├── evidence/                   真实窗口证据采集：X11 截图、xdotool、录制、指标、PNG/GIF 与进程回收
│   └── skills/                     内置 skills 安装
├── .agents/skills/                 DSH 可直接发现；pfk init 生成的唯一来源
│   ├── verify/{SKILL.md,references/verify-detail.md}
│   ├── no-comment-lint/{SKILL.md,references/scan-rules.md}
│   ├── state-machine-evidence/{SKILL.md,references/contract.md}
│   └── ui-evidence/{SKILL.md,references/evidence-cli.md}
├── templates/                      pfk init 与 pfk evidence template 使用的模板
│   ├── AGENTS.md / PULL_REQUEST_TEMPLATE.md / verify.config.json
│   └── EVIDENCE_README.md / EVIDENCE_STEPS.json / EVIDENCE_SEED.mjs
├── assets/fonts/                   状态机 PNG 字体（npm 包不打包，首次渲染按需下载并校验缓存）
├── scripts/                        构建、轻量启动器、e2e
├── tests/                          单元与集成测试（node:test + tsx）
├── verify.config.json              本仓库自己的验证清单（feature: framework）
├── state-machine-evidence/         本仓库自己的状态机验收证据（图片/HTML 不入 git）
└── .github/                        PR 模板与 CI / release / publish workflows
```

## 安装

需要 Node.js ≥ 20.12。

```bash
npm install -g @yakuzaryo/project-framework-kit
pfk --version
npx @yakuzaryo/project-framework-kit --version
```

npm 包不打包状态机字体：首次 `state-machine render` 按需下载字体并校验 SHA-256，可用 `PFK_FONT_DIR` 指向本地字体目录或用 `PFK_CACHE_DIR` 指定缓存。

GitHub [Releases](https://github.com/YakuzaMeikyu/project-framework-kit/releases) 提供 6 个平台的极小启动器（`pfk-linux-x64`、`pfk-linux-arm64`、`pfk-darwin-x64`、`pfk-darwin-arm64`、`pfk-win-x64.cmd`、`pfk-win-arm64.cmd`）。启动器需要本机已有 Node.js ≥ 20.12 与 npm，首次运行会把对应版本的 npm 包安装并缓存到 `~/.cache/pfk/cli/<version>`（Windows 为 `%LOCALAPPDATA%\pfk\cli\<version>`，可用 `PFK_CACHE_DIR` 覆盖），之后直接执行缓存中的 CLI；与 0.3.0 的大二进制相比下载体积缩小约 9.8 万至 14.4 万倍。

从源码构建：

```bash
npm ci
npm run build:binary      # dist/bin/pfk-<os>-<arch> 与 dist/bin/pfk（Windows 为 .cmd）
dist/bin/pfk --version
```

也可 `npm run build` 产出压缩后的 ESM bundle `dist/cli.js`，或开发时 `npm run dev -- --help`。平台矩阵、发布资产守卫等见 [docs/development.md](docs/development.md)。

## 快速开始（在目标项目中采用）

```bash
cd your-project
pfk init
```

`pfk init` 会：

1. 把 4 个内置 skills（含各自 `references/`）生成到 `.agents/skills/`：`verify`、`no-comment-lint`、`state-machine-evidence`、`ui-evidence`。
2. 缺少时写入 `AGENTS.md`、`verify.config.json` 骨架与 `.github/PULL_REQUEST_TEMPLATE.md`；已存在则保留。
3. 把 `.task/`、`.task/cache/` 与状态机/UI 证据图片/HTML 的忽略规则补进 `.gitignore`（保留已有内容、不重复；`--no-evidence-ignore` 跳过）。
4. 已有 `package.json` 时补 `verify`、`lint`、`state-machine` 三个 npm scripts（已有同名脚本不覆盖）。

`pfk init` 幂等；已存在的 skill 文件内容不同时报冲突并 exit 1，用 `--force` 覆盖；`--skill <name>` 可只装部分内置 skill。接下来在 `verify.config.json` 写 finish condition、checks 与证据声明，然后：

```bash
pfk verify doctor
pfk verify run --feature <name>
```

## 命令总览

| 命令 | 作用 |
|---|---|
| `pfk init [path]` | 生成内置 skills + 模板 + `.gitignore` 证据忽略规则，并补 npm scripts |
| `pfk skills list [--json]` / `print <name>` / `install [path] [--skill <name>]... [--force]` | 列出、输出或只安装内置 skills（含 `references/`） |
| `pfk verify doctor [--json] [--no-lint] [--root <dir>]` | 检查环境、配置、no-comment lint、工作区与 `budgets` |
| `pfk verify run --feature <name> [--note <text>] [--cache\|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--no-log-artifacts]` | doctor → 执行 checks（DAG/并发/分组）→ 写 manifest/summary/latest/decisions 与 artifacts；cached 结果默认拒绝，需 `--allow-cached` |
| `pfk verify run --all` / `--changed [--base <ref>] [--head <ref>] [--dry-run]` | 依次运行全部 feature，或按 `paths` 映射只跑受影响 feature |
| `pfk verify plan [--changed] [--base <ref>] [--head <ref>] [--check] [--json]` | 输出 feature 选择计划、`config_sha256`/`source_tree_sha`、未映射 feature 与配置漂移；`--check` 有问题时 exit 1 |
| `pfk verify list [--json]` | 列出 feature 与 finish condition |
| `pfk verify latest [--full] [--json]` | 查看最近一次运行；默认 brief，`--full` 全量，旧 `--brief` 仍接受 |
| `pfk verify prune [--keep N] [--dry-run] [--json]` | 删除旧证据目录，保留最近 N 次（默认 10）、latest 与最近一次 pass |
| `pfk context [--type code\|ui\|docs\|all] [--json]` | 按工单类型输出 AGENTS、相关 SKILL、配置摘要与最新 manifest digest |
| `pfk lint [path] [--json]` | 扫描禁止注释规则；命中 exit 1 |
| `pfk state-machine template <feature\|issue\|pr> [--id <id>]` | 输出可校验的最小 `acceptance.yaml` 起始模板 |
| `pfk state-machine validate <file>` | 校验状态机定义（支持 `fragments` 复用） |
| `pfk state-machine render <file> [--json]` | 渲染 SVG / 2× PNG、`evidence.json`、验收页与画廊；`--json` 输出紧凑 digest |
| `pfk state-machine gallery` / `view [--port 4389] [--host 127.0.0.1]` | 重建静态画廊；仅回环地址的只读预览（GET/HEAD） |
| `pfk evidence doctor [--json]` | 检查 Xvfb、Chrome/Chromium、xdotool 与 X11 socket |
| `pfk evidence capture --url <url> --dir <dir> [--steps file] [--shot out.png] [--crop x,y,w,h] [--record <s>] [--gif out.gif] ... [--clean-profile]` | 一条命令完成 start → 步骤/截图/录制/GIF → stop；输出一行摘要，总是回收会话 |
| `pfk evidence start` / `shot` / `act` / `record` / `gif` / `metrics` / `stop [--clean-profile]` | 分步会话：启动真实窗口、真实输入、截图、录制与指标、本地 GIF、回收会话与可选清理 profile |
| `pfk evidence template <readme\|steps\|seed>` / `port` | 输出证据模板；分配空闲本地端口 |
| `pfk version [--json]` | 输出版本 |

退出码：`0` 成功 / pass；`1` 注释、校验失败、检查失败或缺少证据；`2` 用法错误、配置非法或 verify inconclusive（信号中断为 130/143）。完整参数见 [docs/verify.md](docs/verify.md)、[docs/evidence.md](docs/evidence.md)、[docs/state-machine.md](docs/state-machine.md)。

## 关键规则

- **完成前必须验证**：finish condition 写成可观察、可运行、可判定的结果，运行 `pfk verify run --feature <name>` 取得 `verdict=pass` 的 `.task/evidence/<run-id>/manifest.json`；`git_sha` 必须是当前提交且工作区干净。回复附 latest 指向的 manifest、命令与关键 check。验证项只按 `verify.config.json` 已写明的清单执行。详见 [`.agents/skills/verify/SKILL.md`](.agents/skills/verify/SKILL.md)。
- **禁止注释**：代码、配置、脚本中不得有注释（shebang 除外）；`pfk lint` 命中 exit 1，verify doctor 遇注释以 exit 2 / inconclusive 停下。详见 [`.agents/skills/no-comment-lint/SKILL.md`](.agents/skills/no-comment-lint/SKILL.md)。
- **状态机证据给人类看**：功能更新或修复（GUI 样式与动画效果更新除外）后，由 subagent 直接读取最终源码、测试与 diff，运行 `pfk state-machine template` / `render`；仓库只提交 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（含 SHA-256 与 PR 附件链接），PNG/SVG/HTML 不提交进 git，改为通过 PR 描述/评论附件（`--attach` 或网页粘贴）给人类审核；不要让 subagent 审核已生成的状态机，也不以 subagent 结论代替人类审核。GUI 样式与动画效果更新不需要状态机证据。详见 [`.agents/skills/state-machine-evidence/SKILL.md`](.agents/skills/state-machine-evidence/SKILL.md) 与 [docs/state-machine.md](docs/state-machine.md)。
- **UI 改动证据**：所有 UI 改动都要求真实应用的 Before/After 截图；仅当涉及动效或动画反馈时才要求本地采集、本地拼装的 Before/After GIF 与动画性能指标，纯静态前端改动不需要 GIF。用真实窗口与真实输入，不用 Playwright/Puppeteer/CDP 或 headless 替代；优先用 `pfk evidence capture`（先 `pfk evidence doctor`），采集结束立即回收 Chrome/Xvfb，需要时 `--clean-profile`。PR 保留原有改动内容，不写改动效果的文字描述；证据图片与 GIF 不入 git，改由 PR 描述/评论附件上传，`docs/evidence/<evidence-id>/README.md` 记录元数据、SHA-256 与链接。详见 [`.agents/skills/ui-evidence/SKILL.md`](.agents/skills/ui-evidence/SKILL.md) 与 [docs/evidence.md](docs/evidence.md)。
- **PR 内容**：按 `.github/PULL_REQUEST_TEMPLATE.md`（由 `pfk init` 生成）组织改动内容、Before/After 与性能指标、验证、证据、剩余限制；不写效果文字描述。
- **路径计划、缓存与复用（R2）**：`pfk verify plan --changed/--check` 与 `run --changed` 使用同一 `paths` 映射与保守回退，并报告 `config_sha256`/`source_tree_sha` 指纹与配置漂移。`--cache` 是 opt-in 内容寻址缓存：key 含检查定义、feature `env`、平台/Node/`pfk` 版本、`config_sha256`、`"inputs"` globs 匹配的受跟踪文件与 lockfile 摘要，只缓存 pass 到 `.task/cache/v1/<key>.json`；`--reuse` 仅复用未缓存 pass 且源码树（忽略 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md`、`paths.ignore`）与配置指纹未变的既有结果；cached 命中在 manifest 标 `cached: true` 并引用来源 manifest，未传 `--allow-cached` 时为 `inconclusive`（exit 2）。最终交付证据仍用普通 `run` 的非 cached pass。`.task/cache/` 由 `pfk init` 忽略，CI 可用 `actions/cache@v4` 持久化。详见 [docs/verify.md](docs/verify.md)。
- **上下文与预算**：`pfk context --type code|ui|docs|all` 按工单类型输出最小必读材料（不读取 skill references）；`verify.config.json` 的 `budgets` 可限制 `AGENTS.md`、全部 `SKILL.md` 合计与 `README.md` 的字节数，由 doctor 的 `文档字节预算` 检查。skills 的长内容在 `references/` 按需读取。
- 不把 token、私钥、密码或私有内容写进仓库、日志、证据或 PR。

## 文档与贡献

- [docs/verify.md](docs/verify.md)：`verify.config.json`、manifest、输出、prune、context、budgets、artifact 策略。
- [docs/evidence.md](docs/evidence.md)：UI 证据规则与 `pfk evidence` 全部命令（含 `capture`）。
- [docs/state-machine.md](docs/state-machine.md)：CLI、fragments、template、`render --json` 与证据规则。
- [docs/acceptance-evidence.md](docs/acceptance-evidence.md)：本仓库历史与当前状态机验收证据记录。
- [docs/development.md](docs/development.md)：开发、测试、CI、发布、限制、贡献、来源与许可证。
- [ROADMAP.md](ROADMAP.md)：后续计划（不代表已实现能力）。
- [AGENTS.md](AGENTS.md)：本仓库 Agent 规则（开发、验证与证据要求）。

欢迎通过 [GitHub Issues](https://github.com/YakuzaMeikyu/project-framework-kit/issues) 反馈问题或提交 Pull Request；提交前按 `AGENTS.md` 运行 `npm run lint`、`npm run typecheck`、`npm test` 与 `npm run verify -- run --feature framework`。

## 许可证

本项目采用 [MIT + NO ANTHROPIC License (MITNA-1.0)](LICENSE)（SPDX：`LicenseRef-MITNA-1.0`）：在 MIT 条款基础上排除 Anthropic, PBC 及其关联方，以及通过 Anthropic 模型、服务或工具处理本项目的场景。完整条款与字体许可见 [docs/development.md](docs/development.md#许可证) 与 [LICENSE](LICENSE)。
