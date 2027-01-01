# 开发本仓库、发布与约束

## 开发本仓库

```bash
npm ci
npm run lint          # 禁止注释检查（= pfk lint）
npm run typecheck     # tsc --noEmit
npm test              # node:test 单元/集成测试
npm run build         # 构建 npm 包入口 dist/cli.js
npm run build:binary  # 轻量启动器（POSIX shell / Windows cmd）
npm run verify -- run --feature framework
```

- 单元/集成测试覆盖：npm 包清单与发布工作流（含发布后版本校验与 `pfk --version` 断言）、npm 打包体积 ≤ 0.3.0 的 1/100、多架构启动器目标清单与 CI 构建/发布矩阵及发布资产完整性/体积上限守卫、包内不打包字体与内置 bundle 的 init/状态机渲染、字体按需下载/SHA-256 校验/缓存复用与坏响应拒绝、禁止注释扫描覆盖 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts/.yaml/.sh/.css/Dockerfile/.gitignore/.dockerignore` 与 git ignore、内置 skills 校验/安装/冲突保护（含 4 个 skill 的 `references/` 与 SKILL.md 体积预算、UI 证据/PR 内容规则、模板逐字节一致）、状态机 schema/图结构/渲染/画廊/只读预览与 fragments/template/render --json、verify 的 doctor/pass/fail/inconclusive/缺 artifact/超时（含 SIGTERM→SIGKILL 升级）/信号中断进程树清理/cleanup 钩子/运行后工作区检查/输出头尾保留与截断标注/失败 detail 尾部错误关键字/脱敏/配置校验（v1 兼容 stageReports、v2 paths/needs/group/execution/doctor.lint/budgets/logArtifacts、未知键拒绝/环检测）、DAG 依赖跳过、并发与分组互斥、stageReports 两种报告格式、manifest v2 精简（finish condition hash/ref、通过 check 精简、失败附 excerpt/log/exitCode、artifact_policy）、latest 默认 brief/--full/--brief 兼容、artifact 目录上限与流式 SHA-256、`verify prune`、`pfk context`、`pfk evidence capture` 与 profile 清理、运行时输出摘要、`evidence` 的步骤/尺寸/裁剪解析与 PNG/GIF/指标计算、会话进程回收。
- 启动器用户流程由 `verify.config.json` 的 `framework` feature 驱动：`scripts/e2e.mjs` 分别在子进程驱动 `dist/bin/pfk` 的 `init`/`skills`、`lint`、`state-machine`、`verify`、`evidence` 与 R3 命令（`context`、`verify prune`、`evidence capture`、状态机 fragments/template/render --json 等）。
- `evidence` 的 e2e 需要本机具备 Xvfb、xdotool 与 Chrome/Chromium；本地可用 `PFK_XVFB`/`PFK_CHROME`/`PFK_XDOTOOL` 指定，CI 的 `check` job 安装 `xvfb` 与 `xdotool`。
- 完成门槛：提交后运行 `npm run verify -- run --feature framework`，取得 `.task/evidence/<run-id>/manifest.json` 的 `verdict=pass`（`git_sha` 为当前提交、工作区干净）；`manifest.artifacts` 登记构建产物与证据文件。只跑 typecheck/test/build 是构建门，不是用户流程证据。

## CI 与发布

`.github/workflows/ci.yml`：

- `check`（ubuntu）：`npm ci` → `lint` → `typecheck` → `test` → `build:binary` → 安装 `xvfb`/`xdotool` → `npm run verify -- run --feature framework`；上传验证证据与状态机证据 artifact。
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
- 状态机 PNG 使用 Noto Sans CJK SC 子集（Latin、常用标点、全角符号与 U+4E00–U+9FFF 汉字）与 DejaVu Sans Mono；超出子集范围的字符（如日文假名、CJK 扩展 A 区、emoji）不会渲染。字体保留在仓库 `assets/fonts/`，npm 包不打包；首次渲染在缺少本地字体时从 `v<version>` tag 下载到 `<缓存>/fonts/<version>` 并校验 SHA-256，离线使用可用 `PFK_FONT_DIR` 指向本地字体目录或用 `PFK_CACHE_DIR` 预置缓存；替换字体时同步更新 `src/assets.ts` 的 SHA-256 与 bytes。
- 检查命令通过系统 shell 执行，跨平台脚本需自行兼容（CI 的 `check` 只在 ubuntu 运行 `verify`）。
- 状态机预览只绑定回环地址，不做鉴权；画廊是静态快照，不代替人类验收结论。
- `pfk init` 只在目标已有 `package.json` 时补 npm scripts，不创建 `package.json`；不覆盖已存在的 `AGENTS.md`、`verify.config.json`、`.github/PULL_REQUEST_TEMPLATE.md` 与同名脚本；`.gitignore` 只追加缺失的忽略规则（`.task/` 与证据图片/HTML），保留已有内容（`--no-evidence-ignore` 跳过）。
- 本仓库源码公开，采用 MITNA-1.0（MIT + NO ANTHROPIC）许可；同时以 npm 包 `@yakuzaryo/project-framework-kit` 与 GitHub Releases 的轻量启动器分发。npm 包与启动器都需要 Node.js ≥ 20.12，npm 包依赖由 npm 安装；启动器首次运行还需要 npm 与网络。
- `pfk evidence` 的真实窗口采集仅支持 Linux X11，且依赖系统安装的 Xvfb、Chrome/Chromium 与 xdotool（不随 npm 包或启动器分发，`pfk evidence doctor` 给出缺失提示与安装建议）；macOS/Windows 仍按 `ui-evidence` skill 使用本机工具采集并拼装 GIF。
- `pfk evidence` 每次采样与截图都是真实窗口像素与真实输入；它不判断验收是否通过，也不自动创建 PR 或上传附件，证据 README 与附件仍按 `ui-evidence` / `state-machine-evidence` skill 人工审阅流程执行。
- 本框架仓库独立交付；`git-relay` 仓库迁移到本框架是后续独立工作。

## 路线图

下一阶段计划、优先级与验收目标见 [`ROADMAP.md`](../ROADMAP.md)：按阶段列出 lint/init 修复、verify 统一与并行、Token 预算、CI 配合以及证据治理等事项。路线图只记录计划，不代表当前已实现的能力。

## 参与贡献

欢迎通过 [GitHub Issues](https://github.com/YakuzaMeikyu/project-framework-kit/issues) 反馈问题或提交 Pull Request。提交前请阅读 [`AGENTS.md`](../AGENTS.md)，并按仓库要求运行 `npm run lint`、`npm run typecheck`、`npm test` 与 `npm run verify -- run --feature framework`。

## 来源

本框架抽取并泛化自 `YakuzaMeikyu/git-relay` 仓库内部自用的开发设施：

- `scripts/verify-git-relay.ts` + `docs/agent/verification.md` + `docs/agent/verify-git-relay/SKILL.md` → 通用的 `verify.config.json` 驱动验证器与 `verify` skill；
- `scripts/lint-no-comments.mjs` → 通用的 `pfk lint` 与 `no-comment-lint` skill；
- `state-machine-evidence/`（CLI + schema/render/evidence/gallery/view）与 `.agents/skills/state-machine-evidence/SKILL.md` → `pfk state-machine` 与同名内置 skill；
- `AGENTS.md` 中的验证、禁止注释与状态机证据规则 → 本仓库 `AGENTS.md` 与 `templates/AGENTS.md`；
- `AGENTS.md` 中的 UI Before/After 证据规则与真实浏览器/应用窗口采集、Chrome/Xvfb 回收规范 → `ui-evidence` skill 与 `templates/AGENTS.md`，并补充仅动效/动画反馈改动要求本地采集/拼装 GIF 的低 token 要求、动画性能指标、GUI 样式与动画效果更新免状态机、PR 内容模板与「证据图片/GIF 不入 git、改贴 PR 附件、README 记录链接」规则；
- `wechat-push` 开发工具链调研（P1-3：前端证据采集工具入仓）中散落的临时采集脚本（Xvfb/Chrome 启动、xdotool、XGetImage 截图、GIF 拼装、性能采样）→ `pfk evidence` 内置命令、`templates/EVIDENCE_*` 模板，以及 `ui-evidence` skill 中的命令与前置检查说明。

## 许可证

本项目采用 [MIT + NO ANTHROPIC License (MITNA-1.0)](../LICENSE)（SPDX：`LicenseRef-MITNA-1.0`）许可：在 MIT 条款基础上排除 Anthropic, PBC 及其关联方，以及通过 Anthropic 模型、服务或工具处理本项目的场景；使用非 Anthropic 工具的个人与组织享有完整的 MIT 式使用、修改、分发与商用权利。该许可不是 OSI 认可的开源许可证，完整条款以 [LICENSE](../LICENSE) 为准。`assets/fonts/` 下的字体保留各自附带的许可（OFL / DejaVu）。
