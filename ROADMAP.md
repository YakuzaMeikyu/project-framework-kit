# project-framework-kit 路线图

> 文档状态：实施中（基于消费方 `wechat-push` 当前使用情况扫描与 PFK 源码核对；R0、R1 已完成，npm 0.3.2、0.4.0 与 GitHub Release v0.4.0 已发布；R2 已完成（PR #20，v0.5.0，待合并后发布）；R3 已完成（PR #19，v0.5.0）；wechat-push 的 R1 验收验证与迁移进行中（PR #113）；R4 及之后仍为计划；实施进度在对应条目记录 PR、版本与日期）。
>
> 扫描基线：PFK `main` `bb351b8`（版本 0.3.1；npm 与 GitHub Release 最新均为 0.3.0）；消费方 `wechat-push` `main` `09c2669`；扫描日期 2027-01-01。

## 目的与范围

本路线图基于消费方实际使用 PFK 的情况，确定 PFK 下一阶段要补的能力、顺序与验收标准。扫描为只读：

- 读取消费方仓库的 `package.json`、`verify.config.json`、CI 工作流、验证与证据脚本、`.agents/skills`、状态机与 UI 证据目录；
- 在消费方工作树运行 `pfk verify doctor --json`，在临时 git 仓库复现 `pfk lint` 与 `pfk init`；
- 读取 PFK 本仓库 `main` 的源码、测试、skills、模板、CI 与发布配置，核对能力与限制；
- 未改动消费方代码，未访问生产数据库、运行中的容器或真实用户数据。

范围以 PFK 自身可交付能力为主。消费方 CI 基础设施与业务流程优化单列为外部配合项（见 R4）；`git-relay` 迁移到 PFK 是既有的后续独立工作，不在本路线图内。

## 当前使用情况（扫描结果）

### 使用面

| 能力 | 消费方当前使用方式 | 本次扫描实测 |
| --- | --- | --- |
| `lint` | `npm run lint` = `pfk lint`；CI `lint` job 全局安装 `@yakuzaryo/project-framework-kit@0.3.0` 后运行 `npm run lint` | 本地与 CI 均为 `pfk 0.3.0`；doctor 内 lint 报告 670 个文件无注释。规则声明覆盖 `.tsx/.jsx`，但消费方 49 个 `.tsx`、0 个 `.jsx` 中有 3 行注释，`pfk lint` 未检出 |
| `state-machine` | `npm run state-machine` = `pfk state-machine`；`validate` / `render` 由开发 Agent 调用 | 71 份 `acceptance.yaml` 与 71 份 `evidence.json`；YAML 合计 1,636,171B，中位 21,333B、最大 56,328B、最小 8,156B |
| `verify` | `npm run verify` = `node scripts/verify.mjs`（自研，553 行），配套辅助脚本 245 / 67 / 53 行；CI 三个 verify job 均调用它 | 与 PFK 共用同一份 `verify.config.json`（3 个 feature、5 个 check），但三个 feature 均含自定义字段 `stageReports` |
| `init` / skills | 4 个内置 skill 直接保存在仓库 `.agents/skills/`，PR 模板也在仓库内；AGENTS.md 与 README 手工维护 | 未使用 `pfk init`；PR 模板与 PFK 模板逐字节一致；4 个 skill 中只有 `no-comment-lint` 与 PFK main 一致，`verify`、`state-machine-evidence`、`ui-evidence` 均不同；消费方 skills 合计 25,609B，PFK main 为 28,317B |
| `evidence` | 未使用 `pfk evidence`；UI 证据走自研采集脚本（203 + 118 行）与手动步骤 | 脚本、CI 与开发规则中无 `pfk evidence` 调用；`docs/evidence/` 有 55 个证据目录；证据索引/哈希/PR 附件链接由自研 `scripts/evidence-check.mjs`（618 行）在 `npm test` 中校验 |
| 分发 | 消费方固定 npm 版本 0.3.0 | PFK `main` 为 0.3.1；npm 最新 0.3.0；最新 tag / Release 为 `v0.3.0`；本地已安装 `pfk 0.3.0` |

消费方仓库当前有 670 个 tracked 文件，验证入口与 PFK 不一致：消费方 `verify.config.json` 的 `schemaVersion` 为 1，但它依赖 PFK schema 未声明的 `stageReports`；实际执行的是自研 runner，因此配置不兼容问题没有阻断消费方自身的 CI。

### 实测复现的三处失配

1. **verify 配置不兼容**：在消费方工作树运行 `pfk verify doctor --json`，检查项 `verify.config.json 合法` 失败，三个 feature 均报 `Unrecognized key(s) in object: 'stageReports'`。
2. **lint 漏扫 `.tsx/.jsx`**：在临时 git 仓库放入带行注释的 `a.ts`、带行注释的 `b.tsx`、带块注释的 `c.jsx` 后执行 `pfk lint --json`，仅 `a.ts` 被报告，`.tsx/.jsx` 均被扫描跳过。消费方仓库中 3 行 `.tsx` 注释同样未被 `pfk lint` 报告。
3. **init 未忽略 `.task/`**：在临时 git 仓库执行 `pfk init` 后，`.gitignore` 追加了 9 条状态机/UI 证据图片与 HTML 规则，但不含 `.task/`；消费方自己的 `.gitignore` 则显式忽略 `.task/`。

### 消费方自研 runner 与 PFK verify 的能力差

| 能力 | 消费方 `scripts/verify.mjs` | PFK verify（`bb351b8`） |
| --- | --- | --- |
| 实时输出 | 子进程输出 tee 到终端并落日志 | 全部缓冲到结束才写日志/打印，上限 4MB 且只保留头部 |
| 超时与信号清理 | 超时或 SIGINT/SIGTERM：SIGTERM → 宽限（默认 10s）→ SIGKILL，并清理本次 Docker 资源 | 超时直接 SIGKILL 进程组；无 SIGINT/SIGTERM 清理；超时终止无宽限期 |
| 阶段报告 | 读取 feature 的 `stageReports`（`.task/.../report.json`），输出阶段汇总与失败阶段 | 无此字段，严格 schema 直接拒绝 |
| 变更选择 | `--changed` / `--base` / `--head` / `--dry-run`，复用路径过滤脚本 | 无；`run` 必须指定 `--feature` |
| 失败行为 | 单 feature 内依次跑完全部 check 再汇总 | 首个 check 失败立即停止 |
| manifest | 含 `branch/worktreeClean/durationMs`、check 的 `durationMs/exitCode/stages/log`，artifact 复制进证据目录，另写 `summary.md` | snake_case；check 仅 `{name,status,detail}`（耗时混在字符串），artifact 只登记，无 `summary.md` |
| CLI | `doctor` / `run` / `latest` / `list` + `--changed` | 仅 `doctor` / `run --feature` / `latest` |
| 工作区收尾 | 结束前重新检查工作区是否干净 | 只在开头 doctor 检查；check 运行中产生的未忽略文件不会阻止 `verdict=pass` |

## 差距清单

| 编号 | 差距 | 扫描证据 | 归属阶段 |
| --- | --- | --- | --- |
| G1 | lint 漏扫 `.tsx/.jsx`（也未覆盖 `.mts/.cts`） | 临时仓库复现；消费方 49 个 `.tsx` 含 3 行注释仍通过 | R0 |
| G2 | `init` 不忽略 `.task/`；verify 结束不回检工作区 | 临时仓库复现；PFK `.gitignore`/`src/commands/init.ts` | R0 |
| G3 | verify 缺信号清理、进程树终止、流式输出与尾部保留 | PFK `src/verify/runner.ts` | R0 |
| G4 | 发布链滞后：main 0.3.1、npm/Release 0.3.0；消费方固定 0.3.0 | `package.json`、`src/version.ts`、npm 与 Release 查询 | R0 |
| G5 | verify 配置不兼容消费方 `stageReports`；缺 `paths`、check 依赖/并发/分组、`failFast` | 消费方 `verify.config.json`；`verify doctor` 失败；PFK `src/verify/config.ts` | R1 |
| G6 | verify 缺阶段报告、结构化结果、`--changed/list/all/brief`、doctor 可选跳过 lint | 能力差表；PFK `src/commands/verify.ts` | R1 |
| G7 | 无增量/缓存复用；证据提交后需全量重跑 | 消费方完成标准要求 manifest `git_sha` 等于最终提交 | R2 |
| G8 | Token/上下文成本高：verify 输出与 manifest 冗长、README/skills 体积大、证据采集命令往返多、`.task` 膨胀 | PFK 与消费方文件规模；消费方自研采集脚本仍在使用 | R3 |
| G9 | 消费方 CI 排队与耗时、重复安装/构建 | 消费方 CI 结构与运行记录 | R4（外部配合） |
| G10 | 证据校验、状态机元数据、技能版本治理、平台测试与仓库卫生缺口 | 自研 `evidence-check.mjs`；skills 漂移；16.5MB 历史证据图与 12.7MB 字体仍在 git | R5 |

## 路线图

状态标记：`计划中`（未实施）/ `进行中` / `已完成`。当前 R0.1–R0.5 已完成（npm 0.3.2、0.4.0 已发布，GitHub Release v0.4.0 已创建并与 npm 版本一致）；R1 已实现并发布（PR #16，v0.4.0）；按用户要求，wechat-push 的验收验证与迁移在 v0.4.0 发布到 npm 后进行，当前进行中（PR #113）；R2 已完成（PR #20，v0.5.0，待合并后发布）；R3 已完成（PR #19，v0.5.0，随 R2 合并后发布）；R4、R5 为 `计划中`。

### R0：止血与发布链（P0）

目标：先消除会导致假通过、进程残留或无法升级到修复版本的问题，使消费方能安全升级到新版本。

| 项 | 内容 | 验收 | 依赖/风险 |
| --- | --- | --- | --- |
| R0.1 `lint` 覆盖 `.tsx/.jsx/.mts/.cts`（已完成 · PR #14 · v0.3.2 · 2027-01-01） | 扩展 `src/lint/no-comments.ts` 的文件匹配与 TSX/JSX 解析，补最小测试（行注释/块注释），同步 `no-comment-lint` skill 与 README | 临时仓库中带注释的 `.tsx/.jsx/.mts/.cts` 均报 finding；PFK `npm run lint`、`npm test` 通过 | 修复后消费方现有 3 行 `.tsx` 注释会暴露，消费方需先清理再升级 |
| R0.2 `init` 忽略 `.task/` 与收尾干净检查（已完成 · PR #14 · v0.3.2 · 2027-01-01） | 在证据忽略规则中补 `.task/`（明确 `--no-evidence-ignore` 行为）并补测试；`run` 结束时重新检查工作区，脏工作区不得给 pass | 新仓库 `pfk init` → 提交 → `pfk verify run` 后 `git status` 干净且 doctor 仍 pass；运行中产生未忽略文件时 manifest 不出现 `pass` | 消费方已有 `.task/` 忽略规则；升级后自定义忽略规则保留 |
| R0.3 信号与进程树清理（已完成 · PR #14 · v0.3.2 · 2027-01-01） | 注册 SIGINT/SIGTERM：先 SIGTERM 进程组，宽限期（可配置，默认 10s）后 SIGKILL；Windows 终止进程树；可选 cleanup hook；超时日志记录终止过程 | e2e 启动长耗时子进程并发送 SIGINT/SIGTERM 后无残留，退出码 130/143；超时清理无残留 | 需在 CI 的 Linux 上验证；Windows 至少 smoke |
| R0.4 输出保留与摘要（已完成 · PR #14 · v0.3.2 · 2027-01-01） | 4MB 上限改为保留头尾并标注截断；失败 detail 取尾部与错误关键字行；默认按 check 输出摘要，`--verbose` 实时透传并写完整日志 | 尾部错误在 detail 中可见；完整日志落盘；终端输出显著缩短 | 与 R1/R3 的 digest 输出衔接 |
| R0.5 发布链（已完成 · PR #14 · v0.3.2/v0.4.0 · 2027-01-01：npm Trusted Publisher 配置后 `0.3.2` 与 `0.4.0` 已发布到 npm，GitHub Release `v0.4.0` 已创建且与 npm 版本一致；发布后 npm 版本轮询窗口与 `npx pfk --version` 临时目录校验在 PR #16 增强） | 同步 `package.json`、`src/version.ts`、`package-lock.json` 版本并打 tag，确认 npm 与 Release 资产一致；发布流程纳入必要校验 | `npm view` 与 GitHub Release 版本一致；消费方 CI 固定版本可对齐并断言 `pfk --version` | 打 tag 会触发发布工作流；需观察发布结果 |

### R1：verify 统一与 check 并行（P1）

目标：让 PFK 的 verify 成为消费方唯一的 runner 实现，吸收消费方已经验证过的能力，并支持消费方删除重复脚本。

| 项 | 内容 | 验收 | 依赖/风险 |
| --- | --- | --- | --- |
| R1.1 `verify.config.json` schema v2（已完成 · PR #16 · v0.4.0 · 2027-01-01）（向后兼容 v1） | 正式支持 `stageReports`；增加 `paths`、check 级 `needs`/`group`、feature 级 `execution { maxParallel, failFast }`；可选 `doctor.lint=false` 或 `--no-lint`；保持 strict 校验未知字段 | 消费方现有配置通过 `pfk verify doctor`；v1 配置行为不变；未知键仍被拒绝；补测试 | 需明确 v1 默认串行、`failFast=true` 保持现有语义 |
| R1.2 check DAG / 并发 / 分组（已完成 · PR #16 · v0.4.0 · 2027-01-01） | 无依赖 check 按 `maxParallel` 并发；`needs` 构成 DAG，依赖失败时下游 skip；同 `group` 互斥；`failFast=false` 跑完所有可运行 check，整体 verdict 仍由任一失败决定 | e2e：两个无依赖 check 并行总时长接近较长者；依赖失败下游 skip；同组不重叠；`maxParallel` 生效 | 并发资源冲突（Docker/端口/CPU）需 opt-in；默认串行 |
| R1.3 stageReports 内建（已完成 · PR #16 · v0.4.0 · 2027-01-01） | 读取声明报告，输出每个 check 的阶段通过数与失败阶段名，并写入 manifest `checks[].stages` | fixture 报告在终端显示阶段汇总；失败阶段可在 manifest 与输出中定位 | 与消费方现有 `.task/.../report.json` 格式兼容 |
| R1.4 结构化结果与 manifest（已完成 · PR #16 · v0.4.0 · 2027-01-01） | check 增加 `startedAt/durationMs/exitCode/signal/log/stages`；保留现有 `detail` 兼容；artifact 处理与 `summary.md` 对齐消费方需要；补 `verify list`、`run --all`、`run --changed [--base --head --dry-run]`、`latest --brief` / `--json` | 消费方删除 `scripts/verify.mjs` 后三个 feature 全部通过；`--changed` 选择结果与现有路径过滤逐项一致；`latest --brief` 输出精简摘要 | 涉及 manifest schema 兼容；消费方需同步升级断言 |
| R1.5 流式/摘要输出与 NDJSON（已完成 · PR #16 · v0.4.0 · 2027-01-01） | 子进程输出 tee 到日志文件；默认终端只打印 check 起止与失败摘要（≤4KB），`--verbose` 实时输出；可选 NDJSON 事件流 | 默认输出受限且失败原因完整；`--verbose` 实时可见；日志不丢尾 | 与 R3.1 指标共用 |

R1 已由 PR #16（v0.4.0）实现并通过 PFK 侧单元测试、e2e 与 framework 验证，v0.4.0 已发布到 npm 且 Release v0.4.0 已创建；按用户要求，v0.4.0 发布后执行消费方 `wechat-push` 的 R1 验收验证（删除 `scripts/verify.mjs` 后三个 feature 通过、`--changed` 选择与现有路径过滤逐项一致）与迁移，当前在 PR #113 进行。

### R2：增量、路径选择与复用（P2）

目标：本地与 CI 少跑不必要的验证，消除“只补文档/证据也要重跑全部 feature”的重复成本，同时保持完成门槛 fail-closed。

| 项 | 内容 | 验收 | 依赖/风险 |
| --- | --- | --- | --- |
| R2.1 `paths` + `verify plan --changed`（已完成 · PR #20 · v0.5.0 · 2027-01-01） | 将路径→feature 映射收进配置，提供计划命令、`config_sha256`/`source_tree_sha` 指纹、`--check` 漂移检测与保守回退（未映射 feature/未匹配路径 → 全部 feature）；替代消费方自写路径过滤表 | 本地与 CI 使用同一映射；新增文件漏配时回退全量；配置漂移可检测 | 需覆盖消费方现有路径映射并在消费方迁移 |
| R2.2 内容寻址缓存（opt-in，已完成 · PR #20 · v0.5.0 · 2027-01-01） | `--cache` 的 cache key 含检查定义摘要、feature `env`、平台/Node/`pfk` 版本、`config_sha256`、声明 `inputs` globs 与 lockfile 摘要；只缓存 pass 到 `.task/cache/v1/<key>.json`；manifest 标 `cached: true`、`cache.components` 并引用来源 manifest | 命中缓存可验证命中原因；任一输入/env/lockfile/artifact/来源 manifest 变化 miss；最终完成门槛默认拒绝 cached 或要求显式 `--allow-cached` | 假绿风险；必须 fail-closed 并保留人工审阅入口 |
| R2.3 证据/文档提交复用（已完成 · PR #20 · v0.5.0 · 2027-01-01） | 记录忽略证据与文档路径（`.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md`、`paths.ignore`）后的 `source_tree_sha`；提供 `run --reuse` 复用源码树与配置指纹均未变的既有未缓存 pass | 仅补 `docs/`、`state-machine-evidence/` 等路径时不必重跑；代码或配置变化必须重跑；manifest 同时记录提交与源树指纹 | 需在 finish condition 中明确不触发重跑的路径 |
| R2.4 CI 缓存目录（已完成 · PR #20 · v0.5.0 · 2027-01-01） | `pfk init` 默认忽略 `.task/cache/`，README/verify skill 与本仓库 CI 给出 `actions/cache@v4` 持久化 `.task/cache` 方式 | 消费方 CI 可复用缓存且不污染工作区 | 依赖 R2.2 |

R2 已由 PR #20（v0.5.0）实现并通过 PFK 侧单元测试、e2e、framework 验证与状态机验收证据（`state-machine-evidence/acceptance/verify-r2/`）；`verify plan --changed/--check`、`--cache`、`--reuse`、`--allow-cached`、feature `inputs`、`.task/cache/` 忽略与 CI 缓存文档均已落地，消费方 `wechat-push` 的路径映射迁移与缓存启用仍为后续外部配合项。

### R3：Token 与上下文预算（P2）

目标：降低每次验证与每个工单读取框架材料、日志、manifest 与证据定义的 token 成本，并收敛消费方自研采集中重复的命令往返。

| 项 | 内容 | 验收 | 依赖/风险 |
| --- | --- | --- | --- |
| R3.1 verify 输出 digest（已完成 · 随 R1.5 · PR #19 · 2027-01-01） | 默认只打印每个 check 一行状态+耗时，失败附尾部/错误行摘要（≤4KB）与日志路径；完整日志仅进文件/artifact | 默认 verify 终端输出 ≤4KB（大日志样本）；失败仍可定位 | 与 R1.5 合并实现 |
| R3.2 manifest 瘦身（已完成 · PR #19 · 2027-01-01） | `finishCondition` 存 hash + 配置引用而非全文；checks 默认只保留 `{name,status,durationMs}`，失败才附 excerpt；`latest --brief` 默认，`--full` 才输出全量 | 覆盖性场景 manifest 明显缩小（目标约 -70%）；完成门槛判定所需字段不缺失 | 需保持旧 manifest 可读 |
| R3.3 artifact 策略（已完成 · PR #19 · 2027-01-01） | 默认不递归登记大目录；大文件流式 SHA-256 并记录阈值；日志 artifact 可选；提供 `verify prune --keep N` 且不删当前 pass | 大二进制/目录登记不整文件读入；prune 后保留最近 N 次与当前 pass | 需测大文件与目录边界 |
| R3.4 skills 与 README 拆分（已完成 · PR #19 · 2027-01-01） | 4 个 SKILL.md 保留核心流程与命令，长示例/长规则下沉 references 按需读取；README 拆分长章节（含状态机验收证据章节）；消除 README/AGENTS/模板/skill 间重复 | skills 合计体积目标下降约 40–45%；README 与全读场景 token 下降；核心命令与规则不丢 | 修改 `.agents/skills/**`、`templates/**` 后需重建二进制并跑 framework verify |
| R3.5 `pfk evidence capture`（已完成 · PR #19 · 2027-01-01） | 一条命令完成 start → steps → shot/record → gif/metrics → stop，输出一行摘要与产物路径；profile 可选清理 | 消费方 UI 证据从多次命令往返降为 1–2 次；采集结束无本任务 Xvfb/Chrome 残留 | 仅 Linux X11 可一条命令完成；跨平台仍需本机工具 |
| R3.6 状态机定义瘦身（已完成 · PR #19 · 2027-01-01） | 提供可复用公共片段/模板；`render --json` 输出 digest；引导只保留状态/迁移/关键断言 | 消费方验收 YAML 中位体积下降 20–40%，不牺牲人工审核信息 | 需迁移兼容现有 YAML |
| R3.7 上下文预算与校验（已完成 · PR #19 · 2027-01-01） | 新增 `pfk context`（按工单类型输出 AGENTS + 相关 skill + 配置摘要 + 最新 manifest digest）；对 AGENTS/SKILL/README 设字节预算并在 doctor/CI 检查 | 非 UI 工单框架必读材料下降 20–40%；超预算可被发现 | 需防止模板与消费方漂移 |
| R3.8 本地 `.task` 回收（已完成 · PR #19 · 2027-01-01） | `evidence stop` 后可选清除本次 Chrome profile；`verify prune`；文档给出清理命令 | 典型工单 `.task` 体积显著下降；不影响待审证据 | 依赖 R3.3、R3.5 |

### R4：CI 与项目侧配合（P2，外部为主）

目标：缩短消费方 PR 反馈时间。多数改动在消费方 CI 与 runner 基础设施，PFK 侧提供 R1/R2 能力支撑；详细耗时取证在消费方内部记录中维护。

| 项 | 归属 | 内容 | 验收 |
| --- | --- | --- | --- |
| R4.1 runner 与容量 | 消费方 / 基础设施 | verify / lint / checks 迁移到原生 Linux runner 并保证容量；减少排队 | 抽样对比同 job 迁移前后耗时与排队；PR 绿灯目标 4–5 分钟 |
| R4.2 npm cache 与去重安装 | 消费方 | 各 job 启用 npm cache；减少同一 run 多次 `install:all` | 每个 job 安装步骤耗时下降；记录前后对比 |
| R4.3 拆分 checks | 消费方 | `npm test` 与 `npm run build` 拆分并行（或内部并行，注意端口/CPU 隔离） | checks 关键路径缩短；测试隔离无抖动 |
| R4.4 去掉/前置 `changes` 门 | 消费方 + PFK | 用 R2.1 的 `verify plan --changed` 或轻量路径过滤替代串行 `changes` job | verify job 无需等待串行门；选择结果与全量映射一致 |
| R4.5 并行 feature 内 check | PFK（R1.2） | 消费方对共享 Docker 的 check 设 group 或资源隔离后并行 | feature 耗时相对串行基线可测下降 |
| R4.6 缩短长流程串行 stage | 消费方 | 用阶段报告定位 Top stage；优化轮询/就绪等待；对隔离的成员分支评估并行 | 最长 flow 关键路径可测下降；失败重试只重跑失败 job |
| R4.7 PFK 自身 CI 去重 | PFK | 去掉 `check` 中与 verify 重复的 `build:binary`；`binaries` 矩阵启用 npm cache；PR 只做必要平台冒烟，6 平台完整构建与上传按 main/tag 执行；发布流程复用验证结果或补 verify | PFK PR 墙钟与上传 artifact 体积下降；tag 发布仍校验 6 资产 |

### R5：证据治理与仓库卫生（P3）

目标：把消费方自研校验脚本吸收为 PFK 能力，治理版本/技能漂移与仓库长期维护问题。

| 项 | 内容 | 验收 | 依赖/风险 |
| --- | --- | --- | --- |
| R5.1 `pfk evidence check` | 吸收消费方 `evidence-check.mjs` 能力：证据目录与索引一一对应、README 必填字段、`evidence.json` 与定义/本地渲染文件 SHA-256、PR 附件链接、历史证据白名单 | 在消费方仓库直接运行结果与现有脚本一致；CI 可直接调用 | 需兼容消费方历史证据白名单 |
| R5.2 状态机证据元数据与 diff | `evidence.json` 增加 baseline/改动提交与 PR 附件链接字段；提供 `state-machine diff <baseline> <current>` 或 `--baseline` 供人工审阅 | diff 输出可读的节点/迁移差异；元数据字段校验通过 | 涉及 schema 与旧证据兼容 |
| R5.3 skills/模板版本治理 | skills 写入版本/哈希；提供 `skills status` / `diff` / `update`（默认不覆盖本地修改，显示冲突/差异）；`pfk init` 对已存在 AGENTS/PR 模板给出差异提示 | 消费方能看到当前 skills 与 PFK 版本的差异并安全升级；不会静默覆盖 | 需定义本地定制与漂移区分方式 |
| R5.4 平台与测试矩阵 | CI 在 Linux/macOS/Windows 至少各跑一次 `pfk lint`、`pfk verify` 小夹具与状态机渲染冒烟；明确 Node 版本矩阵（engines 与实际 CI 版本） | 三平台冒烟通过；文档说明支持的 Node 版本 | 依赖 runner 可用性；SEA 构建依赖较新 Node |
| R5.5 发布与仓库卫生 | 补 CHANGELOG、版本 bump/tag 流程、Release SHA256SUMS；迁移仍跟踪的历史证据图/HTML（当前 27 个文件约 16.5MB，含 0.2.2 及更早证据），给出白名单与兼容期；评估 12.7MB 字体的按需/子集策略；`package.json` license 字段与 README 的 SPDX 说明统一；AGENTS.md 测试数量等文档数字与实际一致 | 仓库 tracked 体积显著下降；发布记录可追溯；文档数字与测试一致 | 历史证据迁移涉及链接兼容；需单独变更评审 |
| R5.6 扩展点 | 提供自定义 reporter、check setup/cleanup hook、环境准备钩子，避免项目复制 runner；`stageReports` 作为一等配置 | 消费方可无侵入接入自定义报告/清理 | 需先稳定 R1 schema |

## 里程碑顺序与完成门槛

1. **R0 先行**：消费方升级新版本前先清理现有 `.tsx` 注释，并确认 `.task/` 已忽略。
2. **R1 是主线**：R1 完成后消费方删除重复 verify runner，后续 R2/R3/R4 的收益才能稳定到达消费方。
3. **R2 与 R3 紧跟 R1**：缓存与 Token 优化依赖 R1 的结构化 manifest 与统一 runner。
4. **R4 可与 R0/R1 并行**：runner 迁移与缓存不依赖 PFK 代码，但 R4.4/R4.5 需要 R1/R2 能力。
5. **R5 按需排期**：治理项不阻塞主线，但建议在多个消费方接入前完成 R5.1/R5.3。

每个路线图条目完成后必须留下与 PFK 仓库规则一致的证据：实现提交 + 测试/构建门通过 + `npm run verify -- run --feature framework` 的 `verdict=pass` manifest（`git_sha` 等于最终提交且工作区干净）；涉及功能更新或修复时按仓库规则补齐状态机验收证据。不得通过放宽检查或伪造证据达到路线图目标。

## 跟踪与更新

- 实施条目时在对应行记录 PR 链接、版本与完成日期，并将状态改为 `已完成`；范围变化时同步本文档。
- 消费方升级其固定的 `pfk` 版本后重新扫描一次并更新「当前使用情况」与基线提交；基线提交变化不影响未完成条目的验收目标。
- 本文档只描述计划与验收目标，不代表当前已具备的能力；现有能力以 README 与源码为准。

## 扫描方法与限制

- 扫描为只读快照（2027-01-01）：PFK `main` `bb351b8`、消费方 `main` `09c2669`；版本与发布状态以扫描时的 npm 与 GitHub Release 查询为准，之后可能变化。
- 消费方仓库为私有仓库，本文档只保留汇总计数与不涉及凭据/私有内容的技术事实；详细耗时、Token 取样与内部路径证据保留在消费方内部调研记录中。
- `pfk verify doctor` 配置拒绝、`pfk lint` 未扫描 `.tsx/.jsx`、`pfk init` 未忽略 `.task/` 均在本次扫描中实际复现；verify runner 与 lint/init 的其余缺口来自 PFK `main` 源码核对。
- 本次未访问生产数据库、运行中的成员容器或真实用户数据，未执行消费方真实微信/真实模型验收。
- 路线图中的工作量与耗时目标来自消费方此前调研的估算；实施前应重新采样基线，实施后用同一场景的 Before/After 数据验证。
