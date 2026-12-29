# multi-arch-builds（多架构二进制构建与发布）

- 验收 id：`multi-arch-builds`
- 验收类型：`feature`
- 基线提交：`502c1b4`
- 改动提交：`4012ed5`
- 定义：`state-machine-evidence/acceptance/multi-arch-builds/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/multi-arch-builds/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `target-matrix-guard` | 目标清单、命名与构建入口守卫 | 8 | 8 | 3176×2486 | `8172e61159fd6c660c3e23dea6a16eb743d9e290fe63c1324cf5a81c9ab940e2` | `a3071c53bd844f8df056093e1f9c61f8b02b53607db88f12e3e7022679876b7a` |
| `ci-binaries-matrix` | CI 二进制矩阵：构建、冒烟与 artifact 上传 | 10 | 10 | 7298×1980 | `9b461176f54533cf22951ff52e4f1030c55c6225625a71f460e54f301c2cec23` | `243a36c27763e49eb514b8cc078e97be4c1ae877f3dff778276f2f7e01b32399` |
| `release-assets` | v* tag 发布资产校验与 gh release | 10 | 9 | 5224×2474 | `39c40cbdfbf13fa2346dca8db547658fc92102149625000acd4680f9c3ca62ef` | `8936230e0c4980044d1df12c5c2a0c92a1b2186deb14eafa8f1640d91f9a3188` |

## 文本证据哈希

- `acceptance.yaml`：14158 bytes，SHA-256 `b483e3e37dbf81c1bc85ee3416f568e249c2fdf30171fd82c3fdae51ddb083ff`
- `evidence.json`：3739 bytes，SHA-256 `677a5ff73ecdad6a45c8d0049af3be29d467a38241c25120b541dff2e0d451d9`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/9
- PR 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/9#issuecomment-8184156615

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 4012ed5 的改动：用 `scripts/binary-targets.mjs` 单点定义 Linux、macOS、Windows 的 x64 与 arm64 六个二进制目标及对应原生 GitHub Actions 运行器（ubuntu-latest、ubuntu-24.04-arm、macos-15-intel、macos-15、windows-latest、windows-11-arm）；`.github/workflows/ci.yml` 的 `binaries` 矩阵扩展为全部六个目标，使用 `scripts/smoke-binary.mjs` 做跨平台冒烟测试，并在 `v*` tag 的 `release` job 用 `scripts/check-release-assets.mjs` 校验六个资产齐全后再 `gh release create`；`tests/binary-targets.test.mjs` 守卫目标清单、运行器映射、命名、CI 矩阵、发布资产校验与 README 文档一致。三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；validate 与 render 均以 exit 0 结束。PNG/SVG 与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
