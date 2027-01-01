本仓库自己的状态机验收证据记录与历史说明（正文从 README 拆出）；状态机命令与定义契约见 [state-machine.md](state-machine.md)。

# 本仓库的状态机验收证据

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

![verify 运行状态机](../state-machine-evidence/acceptance/framework/verify-run.png)

![内置 skills 生成状态机](../state-machine-evidence/acceptance/framework/skills-init.png)

![状态机渲染状态机](../state-machine-evidence/acceptance/framework/state-machine-render.png)

0.2.0 新增的 `ui-evidence` 内置 skill 与 AGENTS 模板 GIF 要求由 subagent 直接读取实现提交 `350a520` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence/`（kind=feature，ref=`v0.2.0`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence/acceptance.yaml`（SHA-256 `1209afe1a23a9a3869a2b099345caea6da7cd612ee1e986334450c20b95bd71c`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence/evidence.json`
- 3 张状态机图：
  - `ui-gif-evidence`（13 状态 / 20 迁移，PNG 4236×5188，SHA-256 `c875e32be733a8f567c112e4467e546c340e9eb2bcf88e924bd8a8d3742fa03d`）：UI 改动 Before/After 真实窗口本地采集、立即回收 Chrome/Xvfb、本地拼装 GIF、自检与证据入库、PR 展示；覆盖逐帧送模型、自动化/headless 替代、回收失败与 README 缺失分支。
  - `skill-delivery`（11 状态 / 18 迁移，PNG 7288×2994，SHA-256 `7695bc5b991d76c64ace40c094e0ed858ce2dd62c0318160bd5b1df305831a17`）：`pfk init` / `pfk skills install` 默认生成 4 个内置 skills（含 `ui-evidence`）、幂等、冲突与 `--force`、未知 skill 与退出码。
  - `gif-requirement-checks`（13 状态 / 21 迁移，PNG 12612×3150，SHA-256 `819f959708a8f3b45ec523ea2004153cdcfabd45a1f4aeb77dcc5e94f62a9dd0`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对 4 个内置 skills 与模板 GIF 要求的断言守卫。

![ui-gif-evidence 状态机](../state-machine-evidence/acceptance/ui-evidence/ui-gif-evidence.png)

![skill-delivery 状态机](../state-machine-evidence/acceptance/ui-evidence/skill-delivery.png)

![gif-requirement-checks 状态机](../state-machine-evidence/acceptance/ui-evidence/gif-requirement-checks.png)

0.2.1 把 `ui-evidence` 的 GIF 要求收窄为仅动效/动画反馈类 UI 改动后，由 subagent 直接读取实现提交 `2259c20` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence-motion-only/`（kind=feature，ref=`v0.2.1`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence-motion-only/acceptance.yaml`（SHA-256 `a9d2d48679941dce1ff09841c59853e8363d5d375ef505d9d2e275010973fea0`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence-motion-only/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence-motion-only/evidence.json`（SHA-256 `c350650d3d099b077cad9f2d81cc2273760f098fdf5c10f0d0d5b4369f6f6929`）
- 静态画廊：`state-machine-evidence/acceptance/index.html`
- 2 张状态机图：
  - `ui-evidence-gif-scope`（15 状态 / 22 迁移，PNG 6356×4764，SHA-256 `89df2520a0966f2a1de5d53253b49bc58569fe0a48e55fa3885500feb40b5d62`；SVG 43358 bytes，SHA-256 `3fe30f034cb4f452a52ea73131664e2a8000269db214ca9bf41e149b6d72e972`）：UI 改动范围判定与采集流程，覆盖无 UI 跳过、纯静态 UI 仅 Before/After 截图、动效或动画反馈才要求 Before/After GIF，以及逐帧送模型、自动化/headless、回收残留、README 缺失等拒绝分支。
  - `motion-only-guards`（15 状态 / 27 迁移，PNG 12620×3696，SHA-256 `e535e178e61a5c4e9d94d77899439bc0aa79b66835a51f2e99a1e85c7864de12`；SVG 52056 bytes，SHA-256 `b5f9ba82295306a903f9583187a7b04c6d39e50ed83f3ecb226e835409925f1f`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对仅动效 GIF 要求、静态改动无需 GIF、旧文案失败与二进制重建的守卫。

![ui-evidence-gif-scope 状态机](../state-machine-evidence/acceptance/ui-evidence-motion-only/ui-evidence-gif-scope.png)

![motion-only-guards 状态机](../state-machine-evidence/acceptance/ui-evidence-motion-only/motion-only-guards.png)

0.2.2 改了 GUI 样式与动画效果更新的证据与 PR 内容规则（免状态机、Before/After 截图与动画 GIF、动画性能指标、PR 模板与 `pfk init` 模板生成）后，由 subagent 直接读取实现提交 `6df38e1` 的源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/ui-evidence-pr-rules/`（kind=feature，ref=`v0.2.2`）：

- 定义：`state-machine-evidence/acceptance/ui-evidence-pr-rules/acceptance.yaml`（SHA-256 `93de37c1c73be11d88fed05a324a561a5ffa476f7b9237c06e381583b058e9b5`）
- 验收详情页：`state-machine-evidence/acceptance/ui-evidence-pr-rules/index.html`
- 证据记录：`state-machine-evidence/acceptance/ui-evidence-pr-rules/evidence.json`（SHA-256 `3abfeee5cb5368b5dc3a9c841184aaecfc34ad5fe9906ee0e30d7849e6ef23be`）
- 静态画廊：`state-machine-evidence/acceptance/index.html`
- 3 张状态机图：
  - `ui-evidence-pr-flow`（15 状态 / 24 迁移，PNG 5274×5194，SHA-256 `8ce105c6ef12de17fd840ba9618bc2bc2b6cf5f9b6a09fbb37f24b6ee30bc3cd`；SVG 50003 bytes，SHA-256 `914d6da9f86d6904056a63d97db50478d8902348662d1a2e8065a14b1fa8da16`）：UI 证据范围判定与 PR 内容流程，覆盖无 UI 跳过、纯静态 UI 仅 Before/After 截图、动效或动画反馈 UI 要求 GIF 与动画性能指标、GUI 样式与动画效果更新免状态机，以及自动化/headless、逐帧截图送模型、回收残留、效果文字描述或不完整证据等拒绝分支。
  - `init-pr-template`（14 状态 / 19 迁移，PNG 9452×2336，SHA-256 `c74a449ebbd26455bc736c0ed6ed76391af00e1082eb2f653abb96a16d221834`；SVG 35019 bytes，SHA-256 `06926e0925665c7a77290e0c9c386f125c1074e66682d9d5d9d29860ae5d57c1`）：`pfk init` 生成与保留 `.github/PULL_REQUEST_TEMPLATE.md` 的状态流转，覆盖缺失创建与生成 `.github`、已存在保留、`--no-pr-template` 跳过、退出码与冲突分支。
  - `test-e2e-guards`（13 状态 / 23 迁移，PNG 10500×3632，SHA-256 `c18d9af80bc9b6298d929ff59036818e378714f02d5982d3aa9577baf34afaa7`；SVG 47692 bytes，SHA-256 `0868f03dabb61cc41a35f31f82c374de161cbbb6100af6b24d318d6a16ae2281`）：`tests/skills.test.mjs` 与 `scripts/e2e.mjs` 对 UI 证据/PR 内容规则、PR 模板逐字节一致、幂等与二进制重建的守卫。

![ui-evidence-pr-flow 状态机](../state-machine-evidence/acceptance/ui-evidence-pr-rules/ui-evidence-pr-flow.png)

![init-pr-template 状态机](../state-machine-evidence/acceptance/ui-evidence-pr-rules/init-pr-template.png)

![test-e2e-guards 状态机](../state-machine-evidence/acceptance/ui-evidence-pr-rules/test-e2e-guards.png)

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

0.5.0 前（PR #19，改动提交 `e856934`，基线 `379eb7a`）的 R3 token 与上下文预算优化（verify manifest v2 精简、artifact 阈值/流式 SHA-256/logArtifacts、`verify prune`、`pfk context`、文档字节预算、`pfk evidence capture` 与 `--clean-profile`、状态机 fragments/template/`render --json`）由 subagent 直接读取最终源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/r3-token-budget/`（kind=feature，ref=`PR 19`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/r3-token-budget/acceptance.yaml`（27368 bytes，SHA-256 `d26f6fe50bb1871c9c5e12eed0838b0c1e720c4ae8a4a9b0da22cd1d8c0ddf04`）
- 证据记录：`state-machine-evidence/acceptance/r3-token-budget/evidence.json`（5438 bytes，SHA-256 `2ea4e90d214a346d5b5c537db3c3a6e7dec896db3a25846c0721422175c23915`）
- 说明与附件链接：`state-machine-evidence/acceptance/r3-token-budget/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #19 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/19#issuecomment-8283311207)
- 4 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `verify-r3-lifecycle`（16 状态 / 26 迁移，PNG 9276×2444，SHA-256 `8281412c9de592144a9fe367e91466e537dc077ac5372ad7943eee32c38cfce5`；SVG SHA-256 `7c760fc157c05a3154411f851ccf3eb502aafbb7e468256022ceb45e3f0cb4f2`）：verify run 生命周期（doctor/budgets、feature checks、artifact 策略、manifest v2 精简、latest brief/full 与旧 manifest 兼容、中断与退出码）。
  - `verify-prune-context`（13 状态 / 17 迁移，PNG 4388×2482，SHA-256 `cfb6ea6e95992ca47efff0ce2cfa84304ac4866099ec681d61503371ef0b4a7b`；SVG SHA-256 `5ad720610a36f75e52f297098de0c7f4ae1ecf20e97f4e0c2308e4c67698f9fe`）：verify prune 保留最近 N 次/当前 latest/最近 pass 与 context 按 code/ui/docs/all 选择必读材料及 digest。
  - `evidence-capture`（14 状态 / 20 迁移，PNG 9046×2146，SHA-256 `4b35d15761b75dd4ff8e15cd3b2bd165345a010fdb23dcbd6a109963fd90b380`；SVG SHA-256 `ec392abc8cd7aaf53d217a5cd999b7dec7a194a094dbb6e04faf2745ec2986c9`）：pfk evidence capture 的旗标校验、start、可选 steps/shot/record/gif、finally 回收、profile 清理与退出码。
  - `state-machine-fragments`（16 状态 / 16 迁移，PNG 6166×2620，SHA-256 `aecb0f9e38a04bdf9a27e1553a5dc1805b521aa587b190e0c543139003cf278c`；SVG SHA-256 `dbc60eaf69574e9810e1b9864cb101241afdad2bb712689d08f9187774178837`）：状态机 fragments 合并顺序与上限、图校验、template、validate 与 render 的 --json digest/普通输出。

0.5.0 的 R2（PR #20，实现提交 `d471c7d`，基线 `379eb7a`：`verify plan` 路径计划与指纹/配置漂移、`--cache` 内容寻址缓存与 `--allow-cached` 门槛、`--reuse` 源码树与配置指纹复用、`init` 忽略 `.task/cache/` 与 CI `actions/cache` 文档）由 subagent 直接读取最终源码、测试与 diff 后绘制，存于 `state-machine-evidence/acceptance/verify-r2/`（kind=feature，ref=`d471c7d`；按 0.2.3 规则 PNG/SVG/HTML 不入库，通过 PR 附件展示）：

- 定义：`state-machine-evidence/acceptance/verify-r2/acceptance.yaml`（37614 bytes，SHA-256 `d9c989539da4f07460fa147d68e8e17faa08ac2172c446bc26c30812a4e173dc`）
- 证据记录：`state-machine-evidence/acceptance/verify-r2/evidence.json`（6217 bytes，SHA-256 `703d29e7575d161bddfbfb821cd5ae7a642268a35dd59f9099e4e681eb667302`）
- 说明与附件链接：`state-machine-evidence/acceptance/verify-r2/README.md`
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #20 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/20#issuecomment-8283312233)
- 4 张状态机图（PNG/SVG 贴 PR 附件，不提交进 git）：
  - `plan-drift`（15 状态 / 17 迁移，PNG 9344×1900，SHA-256 `8f238c7b4cd1c8271529e86ca3a12b03b616015ec0821359936df2f1b9c4dfe3`；SVG SHA-256 `94498797c4a57b78473bced6fff7ccd371035082d620aff3288fe4bdedc062cc`）：verify plan 非 --changed/--changed 路径选择、指纹与未映射/漂移检测、--check 与参数退出码。
  - `cache-flow`（16 状态 / 23 迁移，PNG 2618×4778，SHA-256 `85689c8be103366f348d145d1e6efee78d88030da38e8d93674d3000150a7ec0`；SVG SHA-256 `690d366fdce89eea1ab1d2cb1cd40714c25b8ab8b7851b036f39865707283e99`）：--cache key 组成、只缓存 pass、命中校验来源 manifest/日志/artifact 与 --allow-cached 门槛。
  - `reuse-gate`（13 状态 / 17 迁移，PNG 2396×4404，SHA-256 `a4b31519300f05bbc200ce0fbe3794e35e5bb75408ccd2471399c3751f46a523`；SVG SHA-256 `55b5b08ba6af7b940bd692aa884d6a5fb4d597d54b162b388809fa58a57c0f00`）：--reuse 源码树与配置指纹匹配、仅文档/证据复用、源码变化重跑与参数互斥。
  - `init-ci-cache`（15 状态 / 16 迁移，PNG 6472×1884，SHA-256 `b8f2c08fea13cabaa63bab463cf217490d78ec7e739f52eef4f07a7825a859bd`；SVG SHA-256 `9207a8bde01ac9f9f1e93baf556ddecccdc3bace28c5c7d06656dbfea62e4d33`）：pfk init 忽略 .task/cache/ 与 CI actions/cache 持久化。
