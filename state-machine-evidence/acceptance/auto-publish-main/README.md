# auto-publish-main（合并到 main 后按 package.json 版本自动发布 npm 与 Release）

- 验收 id：`auto-publish-main`
- 验收类型：`feature`
- 基线提交：`bb351b8`
- 改动提交：`009a9707e0d161a71e2ebdb4e3bbcc98cbddb74b`
- 定义：`state-machine-evidence/acceptance/auto-publish-main/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/auto-publish-main/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `ci-release-main` | CI release：push main 解析版本，校验资产后创建 tag 与 Release | 12 | 11 | 5382×2096 | `e57cdf86066c2a89c3f1135604d481121caf52d44cf32c358158619bebaf3bd0` | `2ea39fbcf42a77cdf238e2c1bcdfdd261df6e9dfbf90b21ed79a9e0eb27c4c70` |
| `publish-npm` | publish：push main、v* tag 与 workflow_dispatch 校验后发布 npm | 10 | 9 | 5356×1814 | `ccdc8c7cdedf8a14271afc3232d472fe28a0beba2bd6ab2a9c1c30c3cddbc3fb` | `8d4df99736f6977ce6177e86815dbb7f42a857b9e830cb27a28d2c209f6dc7e8` |
| `version-workflow-guards` | 版本一致性与发布工作流守卫测试 | 10 | 9 | 5426×1880 | `3d731b40e36c707ae1654d0ba4407876ca5d5954311ae11a9450670476d26f9b` | `98bba0cf85015e7796be2429c1d777480ea4a3ea4be36a67a0dbd2504b2488d4` |

## 文本证据哈希

- `acceptance.yaml`：15769 bytes，SHA-256 `99323eb20cec4b183e7f07884cf375c934f1279b48dc59340424a3f4c9f08cd6`
- `evidence.json`：4120 bytes，SHA-256 `0d2ce531319310263ce3855cee7ea01b1b43d9a58a031c5676d64154f66c6856`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/12
- After（改动 `009a970`，PFK 0.3.1）：
  - `ci-release-main`：PNG https://github.com/user-attachments/assets/ad28981d-e7cf-4ca6-9333-0c1ad800cf29 ，SVG https://github.com/user-attachments/assets/f9bfd59f-3cf7-4a74-83fa-e50601a637d1
  - `publish-npm`：PNG https://github.com/user-attachments/assets/68961e3c-cdef-4e25-aa16-4b133415527e ，SVG https://github.com/user-attachments/assets/b73f6538-ca4a-4e85-8fef-ecac905a887c
  - `version-workflow-guards`：PNG https://github.com/user-attachments/assets/b52c1f87-2fb1-40b8-989b-3404b0af6881 ，SVG https://github.com/user-attachments/assets/e2638428-9b67-448f-858e-0def6c7414f2

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

此前 `publish.yml` 只在 `v*` tag 触发、`ci.yml` 的 `release` 也只在 `v*` tag 触发；PR #10 将 `package.json` 升到 0.3.1 合并到 `main` 但没有打 `v0.3.1` tag，导致 npm 仍停在 0.3.0。本次改动让合并到 `main` 后自动按 `package.json` 版本发布：

- `.github/workflows/ci.yml` 的 `release` 在 `v*` tag 或 `push` 到 `main` 时运行，先从 `package.json` 解析 `v<version>`（tag 运行时校验 tag 与版本一致），目标版本 Release 已存在则跳过资产校验与创建；否则用 `scripts/check-release-assets.mjs` 校验 6 个目标的二进制资产齐全后 `gh release create` 创建 tag 与 Release（远端无该 tag 时带 `--target "$GITHUB_SHA"`，创建失败但 Release 已存在时也按已存在处理，仍失败则 exit 1）。
- `.github/workflows/publish.yml` 在 `push` 到 `main`、`v*` tag 与 `workflow_dispatch` 时运行，先校验版本（tag 必须与 `package.json` 一致，非 tag 只允许 `refs/heads/main`），再跑 `npm ci`、`lint`、`typecheck`、`test` 构建门，最后查询 npm 上同版本：已存在则跳过，否则 `npm publish --access public --provenance`（发布认证依赖 `NPM_TOKEN` secret 或 npm Trusted Publishing）。
- `tests/package.test.mjs` 与 `tests/binary-targets.test.mjs` 守卫上述工作流触发条件、权限、版本校验、构建门、发布与跳过分支、6 目标资产校验顺序及 README 的发布说明；`verify.config.json` 的 `finishCondition` 同步记录 push main 的发布行为。

三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；`validate` 与 `render` 均以 exit 0 结束。PNG/SVG 与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
