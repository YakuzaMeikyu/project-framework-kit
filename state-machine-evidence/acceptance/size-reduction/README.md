# size-reduction（v0.3.1）

- 验收 id：`size-reduction`
- 验收类型：`feature`
- 基线提交：`65fca26`
- 改动提交：`91dca53`
- 定义：`state-machine-evidence/acceptance/size-reduction/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/size-reduction/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `npm-package-flow` | npm 包：压缩构建、白名单打包与 ≤ 110,721 bytes 体积守卫 | 14 | 18 | 3904×3200 | `82b570a4ed7e86520a4c7df3bbd99c82919d19bd9151cb64f7eb254e7c2ac0ec` | `d0bf1d17c549312219795e62b28d8381c1fde849d8f4bbe4419bd68f12894d25` |
| `font-on-demand` | 字体按需加载：本地字体、缓存校验、下载与失败分支 | 11 | 16 | 5712×2114 | `5509c8690edb18e1b417159370e04a9e4cca0571da04dbef4d17701eb1cce3cb` | `e453a85a24edac27e113819e891826ddd5d4c8cc41a04d5d16fe99540ac04c72` |
| `release-launcher` | 发布启动器：build-binary 生成 POSIX/.cmd 脚本与本机、缓存执行路径 | 12 | 16 | 5794×2270 | `c4d3670fd0dc20b1b2ef338e112fdd2afae493899bc772578ca674e197dd2949` | `1612a1adc85c4ae828be59a5c69638f34d21f0ea4dd45a212b483a735feddf81` |
| `ci-release-assets` | CI 矩阵、发布资产校验与 main/tag 自动 Release（与 npm 发布独立） | 12 | 17 | 5794×2300 | `420908b8d6004f970889cc8b27cdd0660ea965d964ba5a8e9de4bbd6a3745c` | `194faac0d75a379c5322218fafef589b06cfc899016b10b8f9890a4cef10fa37` |

## 文本证据哈希

- `acceptance.yaml`：29176 bytes，SHA-256 `811031688adb94ea928a294051e1d4759ca63bad8237f8952da7ac43514a8a9e`
- `evidence.json`：5158 bytes，SHA-256 `ff606e516d63eb5eb48c92b8dccfbee24116e9befe77ed3a76f0a20403b8f2ac`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/13
- PR 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/13#issuecomment-8279779578

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 `91dca53` 的体积优化改动：`src/assets.ts` 在 npm 包缺少字体时按需下载到缓存并校验 bytes 与 SHA-256；`scripts/build.mjs` 压缩构建 `dist/cli.js`，`package.json` 的 `files` 移除 `assets`，npm 包由 11,072,161 bytes 降到约 78 KB；`scripts/build-binary.mjs` 改为生成约 1.2 KB 的 POSIX/.cmd 启动器（本地 checkout fast path 与 npm 缓存/安装路径），发布资产守卫限制单个资产 ≤ 1,202,481 bytes；同时保留 PR #12 的 `push main`/`v* tag` 自动 Release 与 npm 发布流程。四张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；validate 与 render 均以 exit 0 结束，PNG/SVG 与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
