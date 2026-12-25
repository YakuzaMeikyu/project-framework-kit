---
name: ui-evidence
description: "当 UI 改动需要采集真实应用的 Before/After 证据时使用：所有 UI 改动都要求 Before/After 截图；仅当改动涉及动效或动画反馈时才要求本地采集、本地拼装的 Before/After GIF，纯静态前端改动不需要 GIF。并覆盖真实窗口操作、证据入库与 Chrome/Xvfb 回收。"
---

# ui-evidence：UI 改动的 Before/After 截图与动效 GIF 证据

## 何时使用

- 改动影响用户可见界面（布局、样式、文案、图表、过渡、动画、交互、加载态、主题）时，在提交 PR 前采集证据并加载本 skill。
- 只有涉及动效或动画反馈的 UI 改动才需要 GIF：动画、过渡、加载态/骨架屏动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等。
- 纯静态前端改动（只改布局、样式、文案、图标、静态图表、静态状态等，不涉及任何动效或动画反馈）不需要 GIF，只需 Before/After 截图；不要为这类改动额外采集 GIF。
- 只改后端、脚本或文档且不影响界面时不需要。

## 硬性要求

1. 同一场景、同一视口、同一主题、同一操作步骤下采集 Before 与 After，并标明基线提交与改动提交。
2. PR 必须附真实应用的 Before 与 After 截图。
3. 仅当改动涉及动效或动画反馈时，PR 还必须附 Before 与 After GIF：GIF 用动态画面展示本次改动涉及的动效或交互反馈；纯静态 UI 改动不要求 GIF。
4. 需要 GIF 时，GIF 必须在本地采集、本地拼装：真实窗口像素 → 本地帧序列 → 本地编码 GIF。禁止用面向模型的截图工具逐帧抓帧再拼装。
5. 用真实浏览器/应用窗口接收真实输入（鼠标、键盘、滚动），不用 Playwright / Puppeteer / Selenium / CDP，也不用 headless 截图替代真实窗口。
6. 采集结束立即回收本次启动的 Chrome/Chromium 与 Xvfb。启动 Chrome 必须带任务专属 `--user-data-dir`（放在任务临时目录），回收时只匹配本任务传入的 profile 与 display，不结束其他任务的进程。
7. 证据里不出现 token、密钥、私有账号或真实用户数据；只用明显的假数据或种子数据。

## Token 成本规则

- 需要 GIF 时，逐帧截图送模型：每一帧都是一次图片输入和一次工具往返，成本随帧数与上下文累积快速增长。一段 6–11 秒、20–25fps 的 GIF 有约 86–131 帧，逐帧送模型会达到数万甚至数十万 token 量级。禁止这种做法。
- 本地采集拼装：帧只写入本地磁盘，不进入模型上下文。token 成本只来自编写/调整本地采集脚本与查看一张汇总图。
- 模型自检最多查看一张本地拼好的联系表（contact sheet），或只看最终 GIF 的元数据（尺寸、帧数、时长、字节数）；不要拆帧逐个读取。
- 采集脚本与命令只输出一行摘要（输出路径、尺寸、帧数、时长、字节数），不要打印 base64 或逐帧内容。
- 交付时直接附最终 GIF 文件或链接，不要把帧序列贴进 PR 或对话。

## 采集流程

1. 固定基线：检出或构建基线提交，确认场景、视口、主题、种子数据与操作步骤，记录基线 SHA 与改动 SHA。
2. 启动真实窗口：在任务临时目录创建专属 Chrome profile 与 Xvfb（或使用真实桌面），用 `--app=<url>` 打开应用，固定窗口尺寸、缩放和主题；先触发到与用户一致的状态。
3. 采集 Before 与 After 截图：用真实鼠标、键盘操作到目标状态，分别截取 Before 与 After 静态截图，覆盖本次改动的界面区域。
4. 仅当改动涉及动效或动画反馈时，录制并拼装 GIF：
   - 执行真实操作：用 `xdotool`（Linux）或系统输入方式执行真实鼠标、键盘与滚动，等待动画/过渡进入稳定循环或目标状态。
   - 本地录制并拼装 GIF：
     - Linux（已验证）：Python 用 `ctypes` 调 `libX11` 的 `XGetImage` 按固定 fps 读取窗口像素，Pillow 量化调色板并在本地保存 GIF；或用 `ffmpeg -f x11grab` 录屏后本地转 GIF。
     - macOS：`screencapture -V` 或 `ffmpeg -f avfoundation` 本地录制后转 GIF。
     - Windows：`ffmpeg -f gdigrab` 本地录制后转 GIF。
   - 建议参数：裁剪窗口内容区域、12–25fps、3–8 秒、约 128 色、循环播放；单个 GIF 尽量控制在数 MB 内。录制前把鼠标移到固定位置或移出内容区，避免 hover 闪烁。
5. 立即回收：采集完成后结束本次启动的 Chrome 与 Xvfb，并确认本任务的 profile 与 display 无残留进程。
6. 入库证据：在 `docs/evidence/<evidence-id>/` 保存 Before 与 After 静态截图、`README.md`（场景、基线/改动提交、视口、主题、操作步骤、采集命令、GIF 尺寸/fps/时长/字节、限制）；仅当改动涉及动效或动画反馈时保存 `before.gif` 与 `after.gif`，纯静态 UI 改动在 README 中说明不涉及动效、不需要 GIF。在 PR 中用与该提交对应的链接展示。证据文件过大时可附 PR 附件或链接，但 PR 描述必须可访问。

## 自检清单

- [ ] Before 与 After 同场景、同视口、同主题、同操作步骤，并标明基线提交与改动提交
- [ ] PR 附 Before 与 After 真实应用截图
- [ ] 仅当改动涉及动效或动画反馈时附 Before 与 After GIF；纯静态 UI 改动未额外采集 GIF
- [ ] 需要 GIF 时，Before 与 After GIF 均来自真实应用窗口，且由本地采集与本地拼装
- [ ] 模型上下文没有逐帧截图，最多一张联系表
- [ ] 未使用 Playwright / Puppeteer / CDP 或 headless 替代真实窗口
- [ ] 采集启动的 Chrome/Xvfb 已回收
- [ ] 证据 README 完整，无 token、密钥或私有内容
