# UI 证据采集详细参考

本文件是 `.agents/skills/ui-evidence/SKILL.md` 的详细参考：命令参数、步骤文件、会话回收、平台兜底与自检清单。只在实际采集或排查时读取。

## 为什么用本地采集与本地拼装

- 需要 GIF 时，逐帧截图送模型会让每一帧都变成一次图片输入和一次工具往返，成本随帧数与上下文累积快速增长。一段 6–11 秒、20–25fps 的 GIF 有约 86–131 帧，逐帧送模型会达到数万甚至数十万 token 量级，禁止这种做法。
- 本地采集、本地拼装时帧只写入本地磁盘：真实窗口像素 → 本地帧序列 → 本地编码 GIF，逐帧图片不进入模型上下文。模型自检最多查看一张本地拼好的联系表（contact sheet），或只看最终 GIF 元数据（尺寸、帧数、时长、字节数），不要拆帧逐个读取。
- 采集命令只输出一行摘要（路径、尺寸、帧数、时长、字节数），不要打印 base64 或逐帧内容；交付时直接附最终 GIF 文件或链接，不要把帧序列贴进 PR 或对话。

## 前置条件

`pfk evidence` 面向 Linux X11 真实窗口，随 `pfk` 发布；模板、X11 客户端与 GIF 编码器是 npm 依赖，不需要 Python、Pillow 或 Playwright/Puppeteer。依赖系统安装的 Xvfb、Chrome/Chromium（非 headless）与 xdotool。

- `pfk evidence doctor [--json]` 检查 Chrome/Chromium、Xvfb、xdotool 与 `/tmp/.X11-unix`；缺工具时按提示安装。
- 可用 `--chrome`/`--xvfb`/`--xdotool` 或环境变量 `PFK_CHROME`/`PFK_XVFB`/`PFK_XDOTOOL` 指定工具路径。
- CI 的 `check` job 安装 `xvfb` 与 `xdotool`，使用 runner 自带的 Chrome。
- 真实窗口采集目前仅支持 Linux X11；macOS/Windows 仍按本 skill 用本机工具采集与拼装。

## `pfk evidence capture`（推荐，1–2 次往返）

一条命令完成 start → 可选步骤/截图/录制/GIF/指标 → 必定 stop，输出一行摘要（`--json` 输出对象），始终回收本会话进程：

```bash
pfk evidence capture --url <url> --dir <dir> \
  [--steps <steps.json>] [--shot <out.png>] [--crop x,y,w,h] \
  [--record <seconds>] [--record-dir <dir>] [--record-steps <steps.json>] [--fps 25] \
  [--gif <out.gif>] [--gif-fps 15] [--gif-width 700] [--gif-colors 128] \
  [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] \
  [--timeout 30000] [--display <n>] [--clean-profile] [--json]
```

- `--steps`：启动后执行的步骤文件；`--shot`：步骤后截图输出路径；`--crop`：截图/录制/GIF 使用的裁剪框 `x,y,w,h`。
- `--record <seconds>`：按 `--fps`（默认 25）连续采样真实窗口帧，默认写入 `<dir>/frames`，可用 `--record-dir` 指定；`--record-steps` 用 `at` 秒调度真实操作。
- `--gif <out.gif>`：由本次录制的帧在本地编码 GIF（`--gif-fps` 默认 15、`--gif-width` 默认 700、`--gif-colors` 默认 128）；GIF/指标直接来自本地帧。
- 其余为 `start` 选项（窗口尺寸、位置、语言、稳定等待、启动超时、display、工具路径）；`--clean-profile` 在 stop 成功且无残留时删除本次 Chrome profile 目录。
- 采集结束 `capture` 总是在 finally 中 stop；`--json` 输出含会话、截图、录制、GIF、stop 结果与产物路径的对象。成功时终端只输出一行摘要。

## 分步命令（需要精确控制或重试时）

1. 启动会话：

   ```bash
   pfk evidence start --url <url> --dir <dir> \
     [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--json]
   ```

   自动挑选空闲 display（默认 :90–:199），创建本会话专属 `--user-data-dir`（`<dir>/profile`），以非 headless Chrome `--app=<url>` 打开窗口，写 `<dir>/session.json`。同一目录已有活动会话时拒绝启动，启动前清理过期会话。

2. 真实输入与截图：

   ```bash
   pfk evidence act <session.json> <steps.json>
   pfk evidence shot <session.json> <out.png> [--crop x,y,w,h]
   ```

   `act` 用 xdotool 执行真实鼠标移动/点击/键盘/输入/滚动/等待与截图步骤；`shot` 用 X11 `XGetImage` 直接截取窗口（可裁剪）并输出 `{ path, width, height, bytes, sha256 }`。步骤坐标为窗口左上角相对坐标。

3. 录制与指标：

   ```bash
   pfk evidence record <session.json> --out <frames-dir> --duration <s> [--fps 25] [--steps <steps.json>]
   pfk evidence metrics <frames-dir> [--trigger <s>] [--threshold 0.35] [--long-frame-ms 50] [--out <json>]
   ```

   `record` 按 `at` 秒调度真实操作并连续采样窗口帧，写 `frames/fNNN.png`、`frames.json`（帧时间与触发时间）与 `metrics.json`，返回帧数/触发时间/指标。`metrics.json` 含帧数、采样跨度与帧率、平均/最大帧间隔、长帧阈值与数量、触发到首个视觉变化、视觉变化持续、触发到稳定、稳定耗时、top_diffs 与阈值/缩略图参数。`metrics` 可重算指标或输出到 `--out`。

4. 本地 GIF：

   ```bash
   pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128] [--start <s>] [--end <s>] [--trigger <s>] [--crop x,y,w,h]
   ```

   只在本地读取已保存帧并编码 GIF，帧不进入模型上下文；默认以 `triggerAt` 前后 `-0.4s` 到 `+1.2s` 为片段，返回尺寸、帧数、时长、字节数与 SHA-256。

5. 回收：

   ```bash
   pfk evidence stop <session.json> [--clean-profile] [--json]
   ```

   终止并确认本会话启动的 Chrome（含 `--user-data-dir` 匹配的进程组与 profile 匹配的 Chrome 进程）与 Xvfb（含 display 匹配），返回 `ok` 与 `remaining`；`ok=false` 时继续排查残留进程，不得开始下一个任务。`--clean-profile` 在 stop 成功且无残留时删除本次 profile 目录；与 `capture --clean-profile` 同义。

6. 模板与端口：

   ```bash
   pfk evidence template readme|steps|seed
   pfk evidence port [--host 127.0.0.1] [--json]
   ```

   `template` 输出证据 README、真实输入步骤与种子脚本模板；`port` 分配空闲本地 TCP 端口供临时实例使用。所有 JSON 命令支持 `--json`。

## 步骤文件

步骤文件是数组或 `{ "steps": [...] }`，支持 `move`/`click`/`key`/`type`/`scroll`/`wait`/`shot`，坐标相对窗口左上角；`shot` 可带 `crop: [x,y,w,h]` 与 `out`。`record` 模式用 `at`（秒）调度步骤并连续采样，不接受 `wait` 步骤。示例见 `templates/EVIDENCE_STEPS.json`。

## 会话与能力边界

- `start` 在 `--dir` 下写 `session.json`（display、Chrome/Xvfb PID、`profile/` 路径、窗口 id/几何、URL 与创建时间）并记录本会话专属 `--user-data-dir=<dir>/profile`。
- `stop` 只终止本次会话的进程组、该 profile 目录匹配的 Chrome 进程与该 display 匹配的 Xvfb；`ok=false` 表示仍有残留（exit 1）。
- 步骤文件即可执行的真实输入；`record` 的帧率是目标值，实际帧率/间隔以 `metrics.json` 为准；窗口若被遮挡或页面在采样期间未触发可见变化，指标会如实反映（`changed_frames=0`）。
- 工具选型：npm 包 `x11`（纯 JS X11 协议客户端，`QueryTree`/`GetGeometry`/`GetImage`）与 `gifenc`（纯 JS GIF 量化/编码器）；Xvfb、Chrome/Chromium 与 xdotool 是系统前置工具。不使用 Playwright/Puppeteer/Selenium/CDP/headless、Python `ctypes`+Pillow、`ffmpeg -f x11grab`/`scrot`/`xwd`/ImageMagick 或原生模块。
- `pfk evidence` 每次采样与截图都是真实窗口像素与真实输入；它不判断验收是否通过，也不自动创建 PR 或上传附件。

## 非 Linux X11 平台

- macOS：`screencapture -V` 或 `ffmpeg -f avfoundation` 本地录制后转 GIF。
- Windows：`ffmpeg -f gdigrab` 本地录制后转 GIF。
- 这些平台仍需真实应用窗口与真实输入，GIF 必须本地拼装，采集后回收进程；`pfk evidence` 的 start/record/gif 仅 Linux X11 可用。

## 建议参数

裁剪窗口内容区域、12–25fps、3–8 秒、约 128 色、循环播放；单个 GIF 尽量控制在数 MB 内。录制前把鼠标移到固定位置或移出内容区，避免 hover 闪烁。

## 采集流程清单

1. 固定基线：检出或构建基线提交，确认场景、视口、主题、种子数据与操作步骤，记录基线 SHA 与改动 SHA。
2. 启动真实窗口：在任务临时目录创建专属 Chrome profile 与 Xvfb（或使用真实桌面），用 `--app=<url>` 打开应用，固定窗口尺寸、缩放和主题；先触发到与用户一致的状态。Linux X11 优先用 `pfk evidence capture`（或 `start`）。
3. 采集 Before 与 After 截图：用真实鼠标、键盘操作到目标状态，分别截取 Before 与 After 静态截图，覆盖本次改动的界面区域。
4. 仅当改动涉及动效或动画反馈时录制 GIF 与动画性能指标：对同一场景与操作步骤记录 Before 与 After 可比的帧率、帧耗时、动画耗时/完成时间、掉帧或长帧，注明测量方式；不要编造或只给文字形容。
5. 立即回收：采集完成后结束本次启动的 Chrome 与 Xvfb，确认本任务的 profile 与 display 无残留进程。
6. 记录并贴 PR：在 `docs/evidence/<evidence-id>/README.md` 记录场景、基线/改动提交、视口、主题、操作步骤、采集命令、动画性能指标与测量方式、GIF 尺寸/fps/时长/字节、每张截图/GIF 的 SHA-256、PR 附件链接与限制。仅当改动涉及动效或动画反馈时记录 `before.gif` 与 `after.gif`；纯静态 UI 改动说明不涉及动效、不需要 GIF。截图与 GIF 不写入仓库，改用 PR 描述/评论附件展示，PR 描述必须直接展示可访问的 GitHub 附件图片；贴完附件后 worktree 必须保持干净。

## 自检清单

- [ ] GUI 样式与动画效果更新未生成状态机证据
- [ ] PR 保留原有改动内容，没有改动效果的文字描述，直接给出 Before/After 对比与性能指标
- [ ] Before 与 After 同场景、同视口、同主题、同操作步骤，并标明基线提交与改动提交
- [ ] PR 附 Before 与 After 真实应用截图
- [ ] 仅当改动涉及动效或动画反馈时附 Before 与 After GIF 与 Before/After 动画性能指标；纯静态 UI 改动未额外采集 GIF
- [ ] 动画性能指标来自真实应用窗口，注明采集与测量方式
- [ ] 需要 GIF 时，Before 与 After GIF 均来自真实应用窗口，且由本地采集与本地拼装
- [ ] 模型上下文没有逐帧截图，最多一张联系表
- [ ] 未使用 Playwright / Puppeteer / CDP 或 headless 替代真实窗口
- [ ] 真实窗口采集优先使用内置 `pfk evidence`（或一次 `capture`）
- [ ] 采集启动的 Chrome/Xvfb 已回收（`pfk evidence stop` 返回 `ok=true` 且无残留；需要时加 `--clean-profile` 清理 profile）
- [ ] 截图与 GIF 未提交进 git，均通过 PR 附件展示并在 README 记录链接
- [ ] 证据 README 完整（含基线/改动提交、SHA-256、GIF 与性能指标元数据），无 token、密钥或私有内容
