# verify-r1（ROADMAP R1：verify schema v2、DAG/并行/分组、stageReports、结构化 manifest 与 CLI）

- 验收 id：`verify-r1`
- 验收类型：`feature`
- 基线提交：`0ffbd89`（`origin/main`，PR #14 合并后的 main）
- 改动提交：`c0539d7`（本证据按该最终源码、测试与 diff 绘制）
- 定义：`state-machine-evidence/acceptance/verify-r1/acceptance.yaml`
- 记录：`state-machine-evidence/acceptance/verify-r1/evidence.json`

## 状态机

| 图 id | 标题 | 状态数 | 迁移数 | PNG 尺寸 | PNG SHA-256 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `config-validation` | verify 配置校验：schema v1/v2、扩展字段、needs DAG 与路径安全 | 9 | 13 | 6258×1798 | `61bbceb76f2891db59841344bb11bd31397a920ef6db7332ea3b5e53217eeba7` | `747f29ee4457b2def9884ef60b85198eacddebbf6db868d136c528ffcd8bc8d7` |
| `verify-run` | verify run：doctor、DAG/并行/分组调度、失败跳过、中断、artifacts、cleanup、复检与落盘 | 13 | 21 | 3984×3762 | `92be7999f64bb1a0a54d4d443528c837d8d6877442bf0069c5ab3064c0c707ff` | `c081b8c0ba057f3bdcb5e61c67eb4c0cb94c9c101372fc59cd64d8c9b9030623` |
| `stages-and-evidence` | 阶段报告与证据：stageReports 解析、终端阶段汇总、summary.md 阶段表、结构化 manifest 与 artifact 复制 | 12 | 16 | 2360×4534 | `f4e59bd5044652d650e7e98cac2917241bfc56597a31dc4a723484e806153446` | `33d239c20caa11ae6076de1242d2d4ee02a0db6ad7066910055c6dc4389ee156` |
| `cli-and-output` | verify CLI 与输出模式：list、run --feature/--all/--changed、latest、json/ndjson 互斥与默认输出上限 | 10 | 14 | 2798×3554 | `42c09db082485eba25d773b1f6489ab77eba6ab9e3ac146c6c305ec05d428afc` | `dee17efdee401b96bd1dfe369eb3f3c55522a126e64eec80cd0eff10b1af776d` |

## 文本证据哈希

- `acceptance.yaml`：20855 bytes，SHA-256 `af98a77e1f173998a542622748fbd66463e8f42ac20167bdd332928d8c2e6c29`
- `evidence.json`：5546 bytes，SHA-256 `0648761b8a13941ea931e4c5c18ff468fd7479ba76928b991176f278827644f2`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/project-framework-kit/pull/16
- PR 附件评论：https://github.com/YakuzaMeikyu/project-framework-kit/pull/16#issuecomment-8280746797
- 附件：
  - `config-validation`：PNG https://github.com/user-attachments/assets/c5337c11-416e-4935-977e-df76cfd8a2bd ，SVG https://github.com/user-attachments/assets/a275adc8-7311-4347-99e3-0790ca54d117
  - `verify-run`：PNG https://github.com/user-attachments/assets/9446a7cc-4aca-4af8-aa9d-199cae5992a1 ，SVG https://github.com/user-attachments/assets/fe03c817-a575-4709-9db9-7ec14788929a
  - `stages-and-evidence`：PNG https://github.com/user-attachments/assets/445206b7-6ddc-4230-8450-29a39438db3d ，SVG https://github.com/user-attachments/assets/38992ab1-f9b5-45e9-a970-d67e011a21d5
  - `cli-and-output`：PNG https://github.com/user-attachments/assets/4b359ceb-16cd-47e3-867c-9de519d81ec0 ，SVG https://github.com/user-attachments/assets/37624087-3823-4d20-9f36-f0240580f103

PNG/SVG 图片不提交进 git，通过上述 PR 附件展示（GitHub 托管，合并后仍可查）；哈希以 `evidence.json` 为准。

## 说明

本次 ROADMAP R1 的改动（相对基线 `0ffbd89`，提交 `c0539d7`）：

- R1.1 `verify.config.json` schema v2（向后兼容 v1）：`src/verify/config.ts` 新增 v1/v2 两套严格 schema、默认值归一化、`stageReports` 正式字段、check 级 `needs`/`group`、feature 级 `execution { maxParallel, failFast }`、`paths` 映射与 `doctor.lint`；未知键、v1 中使用 v2 专有字段、`needs` 未知/自依赖/重复/成环、`paths.rules` 引用未声明 feature 均被拒绝；`src/verify/paths.ts` 实现 `--changed` 的路径映射（含忽略目录与无匹配回退）；`src/commands/verify.ts` 的 doctor 支持 `--no-lint` 与 `doctor.lint=false`。
- R1.2 check DAG / 并发 / 分组：`src/verify/runner.ts` 按 `needs` DAG 就绪调度、同 `group` 互斥、`execution.maxParallel` 控制并发；依赖失败或被 skip 时递归标记下游 skip；`failFast=true/false` 控制失败后是否停止启动新 check，整体 verdict 仍由任一失败决定；`SIGINT`/`SIGTERM` 终止进程树并以 130/143 退出；默认串行，并发需在配置中显式 opt-in。
- R1.3 stageReports 内建：`src/verify/stages.ts` 读取声明报告（mtime 不早于 check 开始、未被占用）并解析 `{steps}` 与 `{checks}` 两种格式；`src/verify/runner.ts` 把 `stages` 写入对应 check，终端输出阶段汇总与失败阶段，`summary.md` 增加阶段表。
- R1.4 结构化结果与 manifest：`src/verify/runner.ts` 为 check 写入 `startedAt`/`durationMs`/`exitCode`/`signal`/`log`/`stages` 并保留 `detail`；manifest 记录 `branch`/`worktreeClean`/`durationMs`/`summary`，artifact 复制到 evidence 目录并记录 `evidence`/`size`/`bytes`/`sha256`，缺失项记 `missing: true`；`src/commands/verify.ts` 新增 `verify list`、`run --all`、`run --changed [--base --head --dry-run]`、`latest --brief`/`--json`。
- R1.5 流式/摘要输出与 NDJSON：`src/verify/runner.ts` 把子进程输出 tee 到日志文件，默认终端输出受限（≤4KB），`--verbose` 实时透传；`src/commands/verify.ts` 支持 `--json` 与 `--ndjson`（互斥），NDJSON 依次输出 `run_start`、`doctor_check`、`check_start`、`check_end`、`run_end`。
- 测试与端到端：`tests/verify-r1.test.mjs` 覆盖配置校验、调度、阶段报告、manifest 与 CLI 分支；`scripts/e2e.mjs` 的 `e2eVerify` 在独立 git 仓库验证 schema v2、并发、依赖、分组、阶段报告、`--changed`/`--all`/`--dry-run`、NDJSON、`latest --brief`、默认输出上限与信号退出。

四张图由 subagent 直接读取最终源码、测试与 diff 后绘制并渲染；后续 CI 修订提交（npm 版本轮询窗口与发布后 `npx` 在临时目录重试）仅调整发布工作流，不改变本证据覆盖的 verify 行为；`validate` 与两次 `render` 均以 exit 0 结束，第二次渲染的 PNG/SVG/`evidence.json`/`acceptance.yaml` 哈希与第一次完全一致（可复现）。`render` 会重建仓库中已追踪的 `state-machine-evidence/acceptance/index.html` 画廊，本次已用 `git checkout --` 恢复，未改动 `r0-roadmap` 或其他既有验收目录。

## 限制说明

- 状态机是对源码、测试与 e2e 的抽象，`validate`/`render` 通过只证明定义合法与渲染可复现，不代表人工审核通过，也不代表消费方迁移已完成。
- Windows 信号与进程树终止分支（`taskkill /T` 等）未在本机实测；Linux 侧由 `tests/verify-r1.test.mjs` 与 `scripts/e2e.mjs` 覆盖 `SIGINT`/`SIGTERM` 退出 130/143 与子进程回收。
- 并发 check 可能引发资源冲突（Docker/端口/CPU），需在配置中显式 opt-in；v1 配置默认串行，`failFast=true` 保持原有语义。
- `wechat-push` 消费方的 R1 验收验证（删除 `scripts/verify.mjs` 后三个 feature 通过、`--changed` 选择与现有路径过滤逐项一致）与迁移待 `0.4.0` 发布到 npm 后由后续流程执行，本仓库与本证据不声称已完成。
- `stageReports` 的读取依赖报告 mtime 不早于 check 开始且未被占用；旧报告或并发占用会被跳过，图中按该实现绘制。
