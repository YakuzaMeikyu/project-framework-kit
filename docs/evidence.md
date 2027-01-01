# UI 证据与 `pfk evidence` 采集

UI 改动用真实应用的 Before/After 截图证明结果；仅涉及动效或动画反馈的改动才采集 Before/After GIF 与动画性能指标。`pfk evidence` 把真实窗口会话、真实输入、截图、录制、指标与本地 GIF 编码收进 CLI。规则与流程的 agent 入口见内置 skill [`.agents/skills/ui-evidence/SKILL.md`](../.agents/skills/ui-evidence/SKILL.md)，完整命令与细节见其 [references/evidence-cli.md](../.agents/skills/ui-evidence/references/evidence-cli.md)。

## 规则

- 所有 UI 改动：PR 必须附真实应用的 Before 与 After 截图，同一场景、同一视口、同一主题、同一操作步骤，并标明基线提交与改动提交。
- 仅当改动涉及动效或动画反馈（动画、过渡、加载态/骨架屏动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等）时，才必须附 Before 与 After GIF 与 Before/After 动画性能指标（帧率、帧耗时、动画耗时/完成时间、掉帧或长帧等，注明采集与测量方式）；纯静态 UI 改动（布局、样式、文案、图标、静态图表等）不需要 GIF，也没有动画性能指标。
- GUI 样式与动画效果更新不需要状态机证据；其他功能更新或修复按 [state-machine.md](state-machine.md) 执行状态机证据。
- PR 保留原有改动内容（改了什么、影响范围与关键实现）；改动效果不需要文字描述，直接给出 Before/After 对比图片并在动效更新时列出性能指标。
- 证据必须来自真实浏览器/应用窗口与真实输入；不用 Playwright / Puppeteer / Selenium / CDP 或 headless 截图替代。采集结束立即回收本次启动的 Chrome/Chromium 与 Xvfb，只匹配本任务的 profile 与 display。
- 证据图片与 GIF 不入 git：通过 PR 描述/评论附件上传（`gh pr create/comment --attach` 或网页粘贴；GitHub 托管，合并后仍可查）；仓库只保留 `docs/evidence/<evidence-id>/README.md`，记录场景、基线/改动提交、视口、主题、操作步骤、采集命令、动画性能指标与测量方式、GIF 尺寸/fps/时长/字节、每张图 SHA-256、PR 附件链接与限制。`docs/evidence` 下的图片/GIF 由 `pfk init` 补进 `.gitignore`；历史已入库证据暂留。
- 需要 GIF 时必须本地采集、本地拼装，逐帧截图不得送入模型上下文：采集命令只输出一行摘要，模型自检最多看一张本地联系表或最终 GIF 元数据，交付时附最终 GIF 文件/链接而不是帧序列。
- 证据里不出现 token、密钥、私有账号或真实用户数据；只用明显的假数据或种子数据。

## 前置条件

`pfk evidence` 仅面向 Linux X11 真实窗口，需要系统安装 Xvfb、xdotool 与 Chrome/Chromium（非 headless）；它们不随 npm 包或启动器分发。`pfk evidence doctor` 检查三者与 `/tmp/.X11-unix`；缺工具时按提示安装，或用 `--chrome`/`--xvfb`/`--xdotool` 或环境变量 `PFK_CHROME`/`PFK_XVFB`/`PFK_XDOTOOL` 指定路径。CI 的 `check` job 安装 `xvfb` 与 `xdotool`，使用 runner 自带的 Chrome。工具选型为 npm 包 `x11`（纯 JS X11 客户端）与 `gifenc`（纯 JS GIF 编码器），不需要 Python、Pillow 或 ffmpeg；macOS/Windows 仍用本机真实窗口工具采集后本地转 GIF。

## `pfk evidence capture`（推荐）

一条命令完成 start → 可选步骤/截图/录制/GIF → 总是 stop：

```bash
pfk evidence capture --url <url> --dir <dir> \
  [--steps <steps.json>] [--shot <out.png>] [--crop x,y,w,h] \
  [--record <seconds>] [--record-dir <dir>] [--record-steps <steps.json>] [--fps 25] \
  [--gif <out.gif>] [--gif-fps 15] [--gif-width 700] [--gif-colors 128] \
  [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] \
  [--timeout 30000] [--display <n>] [--clean-profile] \
  [--chrome <path>] [--xvfb <path>] [--xdotool <path>] [--json]
```

- `--steps` 在启动后执行步骤文件；`--shot` 截图；`--crop` 指定截图/录制/GIF 的裁剪框；`--record <秒>` 按 `--fps`（默认 25）连续采样真实窗口帧，默认写入 `<dir>/frames`，可用 `--record-dir` 指定，`--record-steps` 用 `at` 秒调度真实操作；`--gif` 由本次录制的帧在本地编码 GIF（`--gif-fps`/`--gif-width`/`--gif-colors` 仅在提供 `--gif` 时可用）。
- 参数约束：`--gif` 必须同时有 `--record`；`--record-dir`/`--record-steps`/`--fps` 必须同时有 `--record`；`--crop` 必须同时有 `--shot`；`record` 秒数必须为正，`--fps` 在 0–120 之间；校验错误 exit 2。
- 其余为 `start` 选项（窗口尺寸、位置、语言、稳定等待、启动超时、display、工具路径）；`--clean-profile` 在 stop 成功且无残留时删除本次 Chrome profile 目录。
- 成功时人类输出一行：`captured dir=... steps=N shot=... frames=N gif=... metrics=... stopped=ok`（带 `--clean-profile` 时附 `profile_removed=...`）；`--json` 输出含 `ok`、`dir`、`session`、`start`、`steps`、`shot`、`record`、`gif`、`stop`、`profile_removed` 的对象。
- 失败逐条输出 `✘` 并 exit 1；无论如何都会在 finally 中 stop 本会话。`capture` 总是回收本会话进程，减少命令往返。

## 分步命令

```bash
pfk evidence doctor [--json] [--chrome <path>] [--xvfb <path>] [--xdotool <path>]
pfk evidence port [--host 127.0.0.1] [--json]
pfk evidence start --url <url> --dir <dir> [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--json]
pfk evidence shot <session.json> <out.png> [--crop x,y,w,h] [--json]
pfk evidence act <session.json> <steps.json> [--json]
pfk evidence record <session.json> --out <dir> --duration <s> [--fps 25] [--steps <steps.json>] [--json]
pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128] [--start <s>] [--end <s>] [--trigger <s>] [--crop x,y,w,h] [--json]
pfk evidence metrics <frames-dir> [--trigger <s>] [--threshold 0.35] [--long-frame-ms 50] [--out <json>] [--json]
pfk evidence stop <session.json> [--clean-profile] [--json]
pfk evidence template <readme|steps|seed> [--json]
```

- `start`：自动分配空闲 display（默认 :90–:199），创建本会话专属 `--user-data-dir=<dir>/profile`，以非 headless Chrome `--app=<url>` 打开窗口，写 `<dir>/session.json`（display、Chrome/Xvfb PID、profile 路径、窗口 id/几何、URL 与创建时间）；同一目录已有活动会话时拒绝启动，启动前清理过期会话。
- `shot`：X11 `XGetImage` 截取真实窗口（可裁剪），输出 `{ path, width, height, bytes, sha256 }`。
- `act`：用 xdotool 执行真实鼠标移动/点击/键盘/输入/滚动/等待/截图步骤；步骤坐标为窗口左上角相对坐标。步骤文件是数组或 `{ "steps": [...] }`，支持 `move`/`click`/`key`/`type`/`scroll`/`wait`/`shot`；`shot` 可带 `crop: [x,y,w,h]` 与 `out`；`record` 模式用 `at`（秒）调度，不接受 `wait` 步骤。模板见 `templates/EVIDENCE_STEPS.json`。
- `record`：按 `at` 秒调度真实操作并连续采样窗口帧，写 `frames/fNNN.png`、`frames.json`（帧时间与触发时间）与 `metrics.json`，返回帧数/触发时间/指标。`metrics.json` 含帧数、采样跨度与帧率、平均/最大帧间隔、长帧阈值与数量、触发到首个视觉变化、视觉变化持续、触发到稳定、稳定耗时、top_diffs 与阈值/缩略图参数。`metrics` 可重算指标或输出到 `--out`。
- `gif`：只在本地读取已保存帧并编码 GIF，帧不进入模型上下文；默认以 `triggerAt` 前后 `-0.4s` 到 `+1.2s` 为片段，返回尺寸、帧数、时长、字节数与 SHA-256。
- `stop`：终止并确认本会话的 Chrome（含进程组与 profile 匹配进程）与 Xvfb（display 匹配），返回 `ok` 与 `remaining`；人类输出 `stopped session=... clean=... remaining=... profile_removed=...`；`ok=false` 时 exit 1，需继续排查残留，不得开始下一个任务。`--clean-profile` 在 stop 成功且无残留时删除本次 profile 目录。
- `template` 输出证据 README、真实输入步骤与种子脚本模板；`port` 分配空闲本地 TCP 端口供临时实例使用；所有 JSON 命令支持 `--json`。
- `pfk evidence doctor` 只检查环境，不启动会话；`pfk evidence` 不判断验收是否通过，也不自动创建 PR 或上传附件。

## 采集流程与 PR 交付

1. 固定基线：检出或构建基线提交，确认场景、视口、主题、种子数据与操作步骤，记录基线 SHA 与改动 SHA。
2. 启动真实窗口（优先 `pfk evidence capture` 或 `start`），用真实鼠标/键盘操作到目标状态，分别采集 Before 与 After 静态截图。
3. 仅当改动涉及动效或动画反馈时，录制 Before/After 并计算指标（`record`/`metrics`/`gif` 或 `capture --record --gif`），对同一场景与操作步骤给出可比指标并注明测量方式。
4. 立即回收并确认无残留；需要时清理 profile。
5. 写 `docs/evidence/<evidence-id>/README.md` 并贴 PR 附件：截图/GIF 通过 PR 描述/评论附件上传，PR 描述直接展示可访问的 GitHub 附件图片；贴完附件后 worktree 保持干净。模板可由 `pfk evidence template readme` 生成。

## 本机平台与限制

- 真实窗口采集目前仅 Linux X11 支持 `pfk evidence` 的 start/record/gif/stop；macOS/Windows 按 `ui-evidence` skill 用本机工具采集并本地拼装 GIF（如 `screencapture -V`、`ffmpeg -f avfoundation`/`-f gdigrab`），仍需真实窗口、真实输入与进程回收。
- `record` 的帧率是目标值，实际帧率/间隔以 `metrics.json` 为准；窗口若被遮挡或页面在采样期间未触发可见变化，指标会如实反映（`changed_frames=0`）。
- 不使用 Playwright/Puppeteer/Selenium/CDP/headless、Python ctypes+Pillow、`ffmpeg -f x11grab`/`scrot`/`xwd`/ImageMagick 或原生模块替代真实窗口采集。
