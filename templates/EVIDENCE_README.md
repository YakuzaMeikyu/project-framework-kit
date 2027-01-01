# <evidence-id>（Before / After）

需求来源：<来源消息或 issue/PR 链接>。本次为 <GUI 样式更新 / 动效更新 / 功能更新>，按仓库 `AGENTS.md` <需要 / 不需要>状态机证据。

截图与 GIF 不提交进 git，均通过 PR 描述的 GitHub 附件（`gh pr create/comment --attach`）保存。

## 版本

| 项 | 值 |
| --- | --- |
| Before 基线 | `<baseline-sha>` |
| After 改动 | `<changed-sha>` |

## 场景与环境

- 视口：窗口 `<width>x<height>`，位置 `+<x>+<y>`，语言 `<lang>`，主题 `<dark|light>`。
- 采集工具：`pfk evidence`（`pfk evidence doctor` 检查通过；Chrome/Chromium 非 headless，Xvfb 虚拟屏，xdotool 真实输入）。
- 应用与种子数据：临时实例 `http://127.0.0.1:<port>/`，独立临时数据库；仅使用明显的假数据，不含真实 token、密钥或用户数据。
- 种子命令：`node .task/evidence-capture/<evidence-id>/seed.mjs`（按应用实际接口调整，可用 `pfk evidence port` 分配端口）。
- 操作步骤：Before 与 After 使用同一场景、视口、主题、种子数据和操作步骤。
- 采集命令：
  - 一条命令（推荐）：`pfk evidence capture --url http://127.0.0.1:<port>/ --dir .task/evidence-capture/<evidence-id>/before --size <width>x<height> --position <x>,<y> --steps .task/evidence-capture/<evidence-id>/steps.json --shot .task/evidence-capture/<evidence-id>/before.png --clean-profile`（动效改动加 `--record 2.0 --fps 25 --record-steps .task/evidence-capture/<evidence-id>/record-steps.json --gif .task/evidence-capture/<evidence-id>/after.gif`；`capture` 总是 stop 并回收本会话进程）
  - `pfk evidence start --url http://127.0.0.1:<port>/ --dir .task/evidence-capture/<evidence-id>/before --size <width>x<height> --position <x>,<y>`
  - `pfk evidence act .task/evidence-capture/<evidence-id>/before/session.json .task/evidence-capture/<evidence-id>/steps.json`
  - `pfk evidence stop .task/evidence-capture/<evidence-id>/before/session.json --clean-profile`
  - `pfk evidence start --url http://127.0.0.1:<port>/ --dir .task/evidence-capture/<evidence-id>/after --size <width>x<height> --position <x>,<y>`
  - 记录动效（仅动效或动画反馈改动）：
    - `pfk evidence record .task/evidence-capture/<evidence-id>/after/session.json --out .task/evidence-capture/<evidence-id>/after/frames --duration 2.0 --fps 25 --steps .task/evidence-capture/<evidence-id>/record-steps.json`
    - `pfk evidence metrics .task/evidence-capture/<evidence-id>/after/frames --out .task/evidence-capture/<evidence-id>/after/metrics.json`
    - `pfk evidence gif .task/evidence-capture/<evidence-id>/after/frames .task/evidence-capture/<evidence-id>/after/after.gif --fps 15 --width 700`
  - Before 与 After 采集完成后各自执行 `pfk evidence stop`，确认 Chrome 与 Xvfb 无残留；`--clean-profile` 在 stop 成功且无残留时删除本次 profile。

## Before / After 截图

- `before.png`（`<width>x<height>`，`<bytes>` bytes，SHA-256 `<sha256>`）：[附件](<user-attachments-url>)
- `after.png`（`<width>x<height>`，`<bytes>` bytes，SHA-256 `<sha256>`）：[附件](<user-attachments-url>)

## Before / After GIF 与动画性能指标

仅当改动涉及动效或动画反馈时保留本节；纯静态 UI 改动写明“不涉及动效，不需要 GIF”。

- `before.gif`（`<width>x<height>`，`<frames>` 帧，`<duration_ms>`ms，`<bytes>` bytes，SHA-256 `<sha256>`）：[附件](<user-attachments-url>)
- `after.gif`（`<width>x<height>`，`<frames>` 帧，`<duration_ms>`ms，`<bytes>` bytes，SHA-256 `<sha256>`）：[附件](<user-attachments-url>)

测量方式：真实窗口像素由 `pfk evidence record` 以目标 `<fps>`fps 连续采样并写入本地 `frames.json` 与 `metrics.json`；`pfk evidence metrics` 对相邻帧做 160x126 灰度平均绝对差（`threshold`）定位视觉变化开始、结束与稳定帧，帧间隔超过 `long_frame_threshold_ms` 记为长帧；GIF 由同一批本地帧按目标帧率抽帧、缩放到 `<width>` 宽、量化后本地编码，帧不进入模型上下文。

| 指标 | Before（`<baseline-sha>`） | After（`<changed-sha>`） |
| --- | --- | --- |
| 采样帧数 / 实际帧率 | | |
| 平均 / 最大帧间隔 | | |
| 长帧（>`<long_frame_threshold_ms>`ms） | | |
| 触发 → 首个视觉变化帧 | | |
| 视觉变化持续（首变帧 → 末变帧） | | |
| 触发 → 视觉稳定 | | |
| 末次变化 → 稳定 | | |

## 限制

- <未覆盖的平台、浏览器或场景>
