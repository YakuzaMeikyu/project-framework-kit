# r0-roadmap（ROADMAP R0：lint 覆盖、verify 信号/输出/收尾与发布链）

- 验收 id：`r0-roadmap`
- 验收类型：`feature`
- 基线提交：`1eb31bd`（PR #13 体积优化合并后的 main；本 PR 已 rebase 到该基线）
- 改动提交：`a6d9a20`（含 `.github/workflows/ci.yml` 的 Release 后 npm 版本一致性校验、`tests/binary-targets.test.mjs` 对应断言，以及 `ROADMAP.md`/`AGENTS.md`/`README.md`/`verify.config.json` 同步；本证据按该最终源码与 diff 绘制）
- 定义：`state-machine-evidence/acceptance/r0-roadmap/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/r0-roadmap/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `lint-scan` | lint：脚本类型分发、注释 finding 与 shebang 例外 | 11 | 18 | 3916×2748 | `bae25511c7cade7dc7dda7b71032a9fa2a2f0d2811ac2543dd42b5ce26ca979b` | `755872af3178d833fb9a1eefaef1a7fed3c13febcef0b48d1ae3e898eb80d5cc` |
| `verify-run` | verify run：doctor、check 顺序执行、超时/信号、artifacts、cleanup 与收尾复检 | 15 | 22 | 2792×4688 | `dedf4a1dbb3875ec095e235e6c85fd35967fe86ba7a7e59a293edf477679cc8f` | `0f689118ae3da79c414fa74737c59255cc35d5f019d7e143614f127f0c716793` |
| `publish-chain` | 发布链：ci Release、npm 发布与 npm/CLI 版本闭环 | 16 | 19 | 6680×2216 | `820628b1d9608816e8e6a908c2f28b85c95324bad1aa337280839321e683aab0` | `04637859d2092730a6973de7830c651abc23994cfe3e45c4481526f572120f51` |

## 文本证据哈希

- `acceptance.yaml`：24752 bytes，SHA-256 `abec5baaad5a8f1dc7f1d9264fdf1ea09ab6fbc975a0ef009ef5ef2a91a04160`
- `evidence.json`：4065 bytes，SHA-256 `a6992ab4e084254710023ec74bf61e846d66131353ade565760aa5af2dc5c4a4`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/14
- PR 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/14#issuecomment-8280082715
- 附件：
  - `lint-scan`：PNG https://github.com/user-attachments/assets/254efd3c-1571-4740-acad-0be5f9a1e963 ，SVG https://github.com/user-attachments/assets/d4a60202-dd5a-4f32-9c6a-c2abe1973876
  - `verify-run`：PNG https://github.com/user-attachments/assets/6a3c4134-0559-42c7-9700-e615aab573d7 ，SVG https://github.com/user-attachments/assets/c0a0c0c9-f897-43f6-b246-4a7efb1945b2
  - `publish-chain`：PNG https://github.com/user-attachments/assets/f07fb515-a9a4-4887-83bd-a9ab80827882 ，SVG https://github.com/user-attachments/assets/cb24363a-b453-4aab-b6a8-5bd36b79ac11

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本次 ROADMAP R0 止血与发布链的改动：

- R0.1 lint：`src/lint/no-comments.ts` 的扫描扩展名扩到 `.tsx/.jsx/.mts/.cts`，并新增 `scriptKind` 按 `.tsx/.jsx/.mts/.cts` 选择 `ScriptKind`；`tests/lint.test.mjs` 覆盖 `.ts/.tsx/.js/.jsx/.mts/.cts` 的 clean/dirty 样例与 shebang、字符串/JSX 文本例外，`.mjs/.cjs` 走同一脚本分支。
- R0.2 `init` 与收尾：`init` 把 `.task/` 加入证据忽略规则（`--no-evidence-ignore` 跳过）；`verify run` 在 checks、artifacts、cleanup 之后复检 `git status`，不干净时追加失败 check，manifest 不给 pass。
- R0.3/R0.4 verify 运行器：注册 `SIGINT/SIGTERM`，进程树终止按 SIGTERM → 宽限期 → SIGKILL；支持可选 `cleanup`；checks 顺序执行且首个失败即停；输出改为默认每个 check 一行摘要 + `--verbose` 实时透传，完整日志落盘，头尾各 2MB 保留并标注截断，失败 detail 取尾部错误关键词行。
- R0.5 发布链：`package.json`/`src/version.ts`/`package-lock.json` 同步到 0.3.2；`publish.yml` 在 main/v* tag/workflow_dispatch 上校验版本与构建门后发布 npm（同版本已存在则跳过），发布后轮询 npm 注册表版本并断言 `npx pfk --version` 输出 `pfk <version>`；`ci.yml` 的 release 在创建/确认 Release 后新增 `verify npm version matches release`（最多 6 次、每次间隔 15s 轮询 npm 版本等于 `package.json` 版本，否则报“与 Release v<version> 不一致”），`tests/binary-targets.test.mjs` 守卫该步骤位于 `gh release create` 之后及其断言。

三张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；`validate` 与两次 `render` 均以 exit 0 结束，第二次渲染的 PNG/SVG/evidence.json/acceptance.yaml 哈希与第一次完全一致（可复现）。

## 限制说明

- 状态机是对源码、测试与 workflow 文本的抽象；`validate`/`render` 通过只证明定义合法与渲染可复现，不代表人工审核通过，也不代表真实发布已经执行。
- 发布链的远端行为（GitHub Release、npm 注册表、Trusted Publishing、`npx`）本轮没有实际打 tag 或发布；图中的步骤顺序与命令由 `.github/workflows/ci.yml`、`.github/workflows/publish.yml` 与 `tests/binary-targets.test.mjs` 的断言支撑。
- Windows 进程树终止（`taskkill /T`）与信号分支未在本机实测；`tests/verify.test.mjs` 与 `scripts/e2e.mjs` 的信号用例在 `win32` 跳过，Linux e2e 覆盖 SIGINT/SIGTERM 退出 130/143 与子进程回收。
- 超时分支：check 日志与 detail 记 `exit 124`，`verify run` 的 manifest `exit_code` 仍为 1（verdict=fail）；图中按此实现绘制。
- `cleanup` 是可选的；其非 0 退出或抛错只告警，不单独使 run 失败。失败/超时/中断路径在 `finally` 执行 cleanup 后不再做收尾工作区复检。
- 本分支已 rebase 到 `1eb31bd`（PR #13 体积优化合并后的 main）；证据按 rebase 后的最终源码与 diff 绘制，`ci.yml` 的 Release 后 npm 版本一致性校验与 `tests/binary-targets.test.mjs` 断言包含在改动提交 `a6d9a20` 中；本 README 的附件链接在随后的 docs 提交中更新。
- `init` 的证据忽略行为与 `--no-evidence-ignore` 在 `publish-chain` 的 notes 中体现，未单独成图。
