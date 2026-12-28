# AGENTS.md

- 本项目的验证、lint 与状态机证据由 project-framework-kit（命令 `pfk`）提供；内置 skills 在 `.agents/skills/`（`verify`、`no-comment-lint`、`state-machine-evidence`、`ui-evidence`），DSH 等 Agent 会自动发现。
- **完成前必须验证**：先写可判定的 finish condition，再运行 `pfk verify run --feature <name>`（或 `npm run verify -- run --feature <name>`），拿到 `.task/evidence/<run-id>/manifest.json` 的 `verdict=pass`，且 `git_sha` 是当前提交、工作区干净；没有 pass manifest 不得报完成。回复附 `.task/verify/latest.json` 指向的 manifest、命令与关键 check。验证项只按 `verify.config.json` 里已写明的 feature 与 checks 执行，不自动新增，也不放宽 finish condition 来迎合证据。详见 `.agents/skills/verify/SKILL.md`。
- **禁止注释**：代码、配置、脚本中不得有注释（shebang 除外）。提交前运行 `pfk lint`；verify doctor 遇到注释会以 exit 2 / inconclusive 停下。详见 `.agents/skills/no-comment-lint/SKILL.md`。
- **状态机证据给人类看**：每次功能更新或修复（GUI 样式与动画效果更新除外）后，由 subagent 直接读取最终源码、测试与 diff 绘制状态机，运行 `pfk state-machine render <acceptance.yaml>`，把 PNG / SVG / evidence.json 提交给人类在 PR、Issue 或回复中审阅；不要让 subagent 审核已生成的状态机，也不以 subagent 结论代替人类审核。GUI 样式与动画效果更新不需要状态机证据。详见 `.agents/skills/state-machine-evidence/SKILL.md`。
- **UI 改动证据**：涉及 UI 的改动先加载 `.agents/skills/ui-evidence/SKILL.md`；PR 必须附真实应用的 Before 与 After 截图（同一场景、视口、主题，标明基线提交与改动提交）。仅当改动涉及动效或动画反馈（动画、过渡、加载态动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等）时，还须附 Before 与 After GIF，并列出 Before/After 动画性能指标（如帧率、帧耗时、动画耗时/完成时间）；纯静态 UI 改动不需要 GIF，也没有动画性能指标。GIF 必须由真实窗口在本地采集、本地拼装，不得把逐帧截图送入模型上下文；不使用 Playwright/Puppeteer/CDP 或 headless 替代；采集结束立即回收本次启动的 Chrome/Xvfb。
- **PR 内容**：按 `.github/PULL_REQUEST_TEMPLATE.md`（由 `pfk init` 生成）写 PR；保留原有改动内容（改了什么、影响范围与关键实现），改动效果不需要文字描述，直接给出 Before/After 对比图片并在动画/动效更新时列出性能指标；保留验证、证据与剩余限制。
- 不把 token、私钥或密码写进仓库、日志或证据。
