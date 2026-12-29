# npm-publish（v0.3.0）

- 验收 id：`npm-publish`
- 验收类型：`feature`
- 基线提交：`1fe4971`
- 改动提交：`4cf7f9b`
- 定义：`state-machine-evidence/acceptance/npm-publish/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/npm-publish/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `manifest-guard` | 包清单、版本与 lockfile 同步及测试守卫 | 10 | 13 | 5250×2686 | `26b5a2aa8fa27ddc44d4631e009973c1bc422d141eaf98f73cdc705fb3181a9b` | `89185c33f75b902386f6c43fd030c9b4c8ee244c547f450fa8acadd640f1688a` |
| `bundle-pack-runtime` | npm bundle 构建、打包文件清单与无 SEA 运行 | 12 | 16 | 8406×2790 | `cbad789ec139ba6387321e827bad79a6b9f173c580d4c919293ea5d6556d7944` | `cfe87bd2bf8f1c21e666235a06295df4694c7e076b738a7d2bb5d1fc139b1e14` |
| `tag-publish-workflow` | v* tag 触发 npm 发布工作流 | 11 | 14 | 7290×2594 | `156285b22b4efebd7821abf82615eb36edc00f568bc8dd896b243f91be25c05e` | `c400d304f89dab863d75b70630d5b12eb531fab7b038ce029990f42ede95b6e1` |

## 文本证据哈希

- `acceptance.yaml`：17751 bytes，SHA-256 `cdf7843ecc19b16f7cfab8b8f180b58873b57c1e2a383bcf39f13a548b8ee46e`
- `evidence.json`：3382 bytes，SHA-256 `68b2d1aeca796b98905b2497175f3c53731594a1723a24b273572c2bc86fa8a8`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/7
- PR 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/7#issuecomment-8182849961

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本验收覆盖 4cf7f9b 的改动：把 pfk 发布为 scoped npm 包 `@yakuzaryo/project-framework-kit`（v0.3.0）。`package.json` 去掉 `private`、声明 `files`/`publishConfig`/`repository`/`prepack`，`src/version.ts` 与 `package-lock.json` 版本保持一致并由 `tests/package.test.mjs` 守卫；`scripts/build.mjs` 以 `packages: external` 构建 `dist/cli.js`，`src/assets.ts` 在非 SEA 下用 `createRequire` 解析 `@resvg/resvg-wasm` 并读取包内字体，打包清单与无 SEA 运行由测试覆盖；`.github/workflows/publish.yml` 在 `v*` tag 校验版本、执行 lint/typecheck/test，npm 已存在同版本则跳过，否则 `npm publish --access public --provenance`。三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；validate 与 render 均以 exit 0 结束。PNG/SVG 与 HTML 只是本地生成物，人工审核入口在 PR 附件与当前对话。
