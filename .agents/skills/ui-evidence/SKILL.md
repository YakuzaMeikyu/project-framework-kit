---
name: ui-evidence
description: "当 UI 改动需要采集真实应用的 Before/After 证据时使用：所有 UI 改动都要求 Before/After 截图；仅当改动涉及动效或动画反馈时才要求本地采集、本地拼装的 Before/After GIF 与动画性能指标，纯静态前端改动不需要 GIF。用内置 `pfk evidence` 命令在真实 Xvfb + 非 headless Chrome/Chromium + xdotool 环境完成会话管理、真实输入、XGetImage 截图、录制、指标 JSON 与本地 GIF 编码并回收本会话进程。GUI 样式与动画效果更新不需要状态机证据；PR 保留原有改动内容，不写改动效果的文字描述，直接给出 Before/After 对比与性能指标。证据图片与 GIF 不入 git，改为贴 PR 附件，仓库只保留 README 记录与链接，并覆盖真实窗口操作与 Chrome/Xvfb 回收。"
---

# ui-evidence：UI 改动的 Before/After 截图、动效 GIF 与动画性能证据

## 何时使用

- 改动影响用户可见界面（布局、样式、文案、图表、过渡、动画、交互、加载态、主题）时，提交 PR 前采集证据并加载本 skill。
- GUI 样式与动画效果更新不需要状态机证据；其余功能更新或修复按 `.agents/skills/state-machine-evidence/SKILL.md` 执行。
- 仅动效或动画反馈类 UI 改动（动画、过渡、加载态/骨架屏动画、悬停/点击/聚焦交互反馈、滚动驱动效果等）才需要 GIF 与动画性能指标；纯静态前端改动（只改布局、样式、文案、图标、静态图表、静态状态等）不需要 GIF，只需 Before/After 截图。只改后端、脚本或文档时不需要。

## 硬性要求

1. 同一场景、同一视口、同一主题、同一操作步骤下采集 Before 与 After，并标明基线提交与改动提交。
2. PR 必须附真实应用的 Before 与 After 截图。
3. PR 保留原有改动内容（改了什么、影响范围与关键实现）；改动效果不需要文字描述，直接给出 Before/After 对比图片并列出性能指标。
4. 仅当改动涉及动效或动画反馈时，PR 还必须附 Before 与 After GIF（动态展示本次改动的动效或交互反馈）与 Before/After 动画性能指标（同一场景与操作步骤下可比的帧率、帧耗时、动画耗时/完成时间、掉帧或长帧等，注明采集与测量方式；数据必须来自真实应用窗口，不得编造）；纯静态前端改动（仅布局、样式、文案、图标、静态图表、静态状态）不需要 GIF，只需截图。
5. 逐帧截图不得送入模型上下文：需要 GIF 时必须在本地采集、本地拼装（真实窗口像素 → 本地帧序列 → 本地编码 GIF），采集命令只输出一行摘要，自检最多看一张本地联系表或最终 GIF 元数据。
6. 用真实应用窗口接收真实输入（鼠标、键盘、滚动），未使用 Playwright / Puppeteer / CDP 或 headless 替代真实窗口。
7. 采集结束立即回收本次启动的 Chrome/Xvfb，只匹配本任务的 profile 与 display；Chrome 必须带任务专属 `--user-data-dir`（放在任务临时目录）。
8. GUI 样式与动画效果更新不需要状态机证据。
9. 证据图片与 GIF 不入 git：通过 PR 描述/评论附件上传（`gh pr create/comment --attach` 或网页粘贴；GitHub 托管，合并后仍可查），仓库只保留 `docs/evidence/<evidence-id>/README.md`（场景、提交、SHA-256 与 PR 附件链接）；`docs/evidence` 下的图片与 GIF 已由 `.gitignore` 忽略，历史入库证据暂留、迁移另行处理。
10. 证据里不出现 token、密钥、私有账号或真实用户数据；只用明显的假数据或种子数据。

## 采集流程

1. 固定基线并记录基线/改动 SHA；Before 与 After 使用相同的场景、视口、主题、种子数据与操作步骤。
2. Linux X11 优先用 `pfk evidence capture` 一条命令完成 start → 步骤/截图/录制/GIF → stop；分步时用 `start`/`act`/`shot`/`record`/`gif`/`metrics`。
3. 采集后确认 stop 成功且无残留（`pfk evidence stop` 或 `capture` 的 finally stop；需要时加 `--clean-profile`）。
4. 在 `docs/evidence/<evidence-id>/README.md` 记录场景、基线/改动提交、视口、主题、操作步骤、采集命令、指标与测量方式、GIF 尺寸/fps/时长/字节、每张截图/GIF 的 SHA-256、PR 附件链接与限制；仅动效改动记录 `before.gif`/`after.gif`。截图与 GIF 用 PR 描述/评论附件（`--attach`）展示，贴完附件后 worktree 保持干净。

## 内置采集命令：`pfk evidence`

仅面向 Linux X11 真实窗口，依赖系统安装的 Xvfb、Chrome/Chromium（非 headless）与 xdotool；`pfk evidence doctor` 检查环境，缺工具用 `--chrome`/`--xvfb`/`--xdotool` 或 `PFK_CHROME`/`PFK_XVFB`/`PFK_XDOTOOL` 指定路径。

- 推荐：`pfk evidence capture --url <url> --dir <dir> [--steps steps.json] [--shot out.png] [--crop x,y,w,h] [--record <s>] [--record-dir dir] [--record-steps file] [--fps 25] [--gif out.gif] [--gif-fps 15] [--gif-width 700] [--gif-colors 128] [--clean-profile]`，另接 `start` 的窗口/display/工具选项；总是 stop 本会话，成功输出一行摘要（`--json` 输出对象）。
- 分步：`pfk evidence start --url <url> --dir <dir> [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--display <n>] [--json]`；`pfk evidence act <session.json> <steps.json>`；`pfk evidence shot <session.json> <out.png> [--crop x,y,w,h]`；`pfk evidence record <session.json> --out <frames-dir> --duration <s> [--fps 25] [--steps file]`；`pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128]`；`pfk evidence metrics <frames-dir> [--trigger <s>]`；`pfk evidence stop <session.json> [--clean-profile]`。
- `pfk evidence template readme|steps|seed` 输出 README、步骤与种子模板；`pfk evidence port [--host 127.0.0.1] [--json]` 分配端口。完整参数、步骤格式、回收与 token 成本说明见 [references/evidence-cli.md](references/evidence-cli.md)。
