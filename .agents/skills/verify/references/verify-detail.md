# verify 详细契约

本文件是 `.agents/skills/verify/SKILL.md` 的详细参考，只在需要查字段、输出格式或边界时读取。

## `verify.config.json` 完整字段

配置入口在项目根目录。`schemaVersion` 支持 `1` 与 `2`，v2 向后兼容 v1：v1 仍接受 `stageReports`，但 `paths`、`inputs`、check 级 `needs`/`group`、feature 级 `execution`、`doctor`、`budgets`、feature 级 `logArtifacts` 仅 v2 允许。v1 与 v2 都拒绝未知字段。

```json
{
  "schemaVersion": 2,
  "doctor": { "lint": true },
  "budgets": { "agents": 12000, "skills": 20000, "readme": 14336 },
  "paths": {
    "ignore": ["docs/**", "README.md"],
    "rules": [{ "pattern": "shared/**", "features": ["flow", "build"] }],
    "baseRefs": ["origin/main", "main"]
  },
  "features": {
    "flow": {
      "description": "主流程",
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "logArtifacts": true,
      "checks": [
        { "name": "构建", "run": "npm run build", "timeoutSeconds": 300, "group": "heavy" },
        { "name": "真实流程", "run": "node scripts/e2e.mjs", "needs": ["构建"], "group": "heavy" },
        { "name": "独立检查", "run": "node scripts/lint.mjs" }
      ],
      "execution": { "maxParallel": 2, "failFast": false },
      "paths": ["src/**", "scripts/**"],
      "inputs": ["src/**", "scripts/**", "package-lock.json"],
      "stageReports": [".task/flow/report.json"],
      "artifacts": ["dist/app.js", ".task/flow/report.json"],
      "env": { "APP_BASE": "http://127.0.0.1:8091" },
      "redact": ["replace-with-secret-literal"],
      "cleanup": "node scripts/cleanup.mjs"
    }
  }
}
```

### 顶层字段

- `schemaVersion`：`1` 或 `2`，必填。
- `doctor`（仅 v2，可选）：`lint=false` 时 doctor 与 run 跳过 `no-comment lint`；单次命令可用 `--no-lint` 覆盖。
- `paths`（仅 v2，可选）：`--changed` / `verify plan --changed` 的路径映射。`ignore` 中的路径不触发任何 feature 且参与 `source_tree_sha` 忽略；`rules[].pattern` 映射到已声明的 `features`；feature 级 `paths` 等价于把该模式映射到该 feature。任一非忽略路径未匹配规则时保守回退为全部 feature；未配置任何映射时同样回退全部。`baseRefs` 是未传 `--base` 时依次尝试的基线（默认 `wechat/main`、`origin/main`、`main`）。通配符语法为 `**`、`*`、`?`。
- `budgets`（仅 v2，可选，字节）：`agents`、`skills`、`readme` 分别限制 `AGENTS.md`、全部内置 `SKILL.md` 合计、`README.md` 的体积。配置后 doctor 增加 `文档字节预算` 检查，超出即 doctor 失败；不配置时不检查。
- `features`：可以为空（`pfk init` 写入的骨架），此时 `run` 会提示先写 feature。

### feature 字段

- `finishCondition`（必填）：可观察、可运行、可判定的完成条件；不能是「测试通过」之类的同义反复。manifest 不存全文，只存 `finish_condition_sha256` 与 `finish_condition_ref`。
- `checks`（必填，1–100 项）：在仓库根目录用 shell 执行（POSIX `/bin/sh -c`，Windows `cmd.exe /d /s /c`）；`name` 唯一，`timeoutSeconds` 默认 300。默认串行、首个失败即停（`failFast=true`），与旧版行为一致。超时先向检查进程树发送 SIGTERM，宽限期（`PFK_VERIFY_KILL_GRACE_MS`，默认 10000ms）后仍未退出再 SIGKILL，并把终止步骤写入检查日志与失败 detail。
- check 级 `needs`（v2，可选）：依赖的其他 check 名称，构成 DAG（拒绝未知名称、自依赖、重复与环）；依赖失败或被跳过时下游写为 `status=skip` 并在 `detail` 标出阻塞依赖。
- check 级 `group`（v2，可选）：同组 check 互斥，不会同时运行；不同组与无组 check 仍可按 `maxParallel` 并发。
- feature 级 `execution`（v2，可选）：`maxParallel`（1–32，默认 1）限制并发 check 数；`failFast`（默认 true）在任一 check 失败后不再启动新的无关 check，`false` 时跑完所有可运行 check，整体 `verdict` 仍由任一失败决定。并发需 opt-in，涉及共享 Docker/端口/CPU 的 check 应设同 `group` 或资源隔离。
- `stageReports`（可选，v1/v2）：声明的报告文件（仓库内相对路径）在 check 结束后读取其 mtime 不早于该 check 开始的报告，兼容 `{ steps: [{ name, status, durationMs, detail }] }` 与 `{ checks: [{ name, ok, durationMs, detail }] }` 两种格式；阶段写入 manifest `checks[].stages`，终端输出 `阶段：x/y 通过；失败阶段：...`，`summary.md` 附阶段表。同一报告只归属第一个读取到它的 check。
- `paths`（仅 v2，可选）：该 feature 的改动路径映射，见顶层 `paths`。
- `inputs`（仅 v2，可选）：`--cache` 的声明输入 globs（仓库内相对通配符）。缓存 key 计入匹配的受跟踪文件摘要；未声明时保守使用全部受跟踪文件（排除 `.task/**`）；声明后匹配不到文件则跳过缓存并真实运行。lockfile 摘要始终额外计入。
- `artifacts`（可选）：声明必须存在的证据文件或目录（仓库内相对路径）；缺失则 fail 并在 `artifacts` 记录 `{ path, missing: true }`；存在的文件复制到 `.task/evidence/<run-id>/artifacts/<path>`，按 `path`、`sha256`、`bytes`、`size`、`evidence` 写入 manifest。目录展开受目录登记上限约束（见下节）。
- `env`（可选）：追加给 checks 的环境变量。runner 额外注入 `PFK_VERIFY_RUN_ID`、`PFK_VERIFY_FEATURE`、`PFK_VERIFY_ROOT`、`PFK_VERIFY_EVIDENCE_DIR`。
- `redact`（可选）：日志、check detail、错误、阶段名称/明细与 manifest 中出现这些字面量时替换为 `***`。不要把秘密写进配置，检查脚本应自行脱敏。
- `cleanup`（可选）：一次运行结束（pass、fail、超时或收到信号）后执行的 shell 清理钩子，用于释放临时资源；超时由 `PFK_VERIFY_CLEANUP_TIMEOUT_SECONDS` 控制（默认 30s），输出写入 `cleanup.log` 并登记为 artifact；非 0 退出只告警，不改变 verdict。
- `logArtifacts`（仅 v2，可选，默认 true）：为 false 时仍写日志文件与 `checks[].log`，但不把日志登记为 artifacts，也不计算日志 SHA-256。CLI `--no-log-artifacts` 可对单次运行关闭，覆盖配置值。

## artifact 策略与上限

manifest 记录 `artifact_policy`：

```json
{
  "max_files_per_directory": 50,
  "max_bytes_per_directory": 52428800,
  "stream_hash_threshold_bytes": 1048576,
  "log_artifacts": true
}
```

- 默认值可用环境变量覆盖：`PFK_ARTIFACT_MAX_FILES`、`PFK_ARTIFACT_MAX_BYTES`、`PFK_ARTIFACT_STREAM_HASH_BYTES`。
- 声明目录登记超过文件数或字节数上限时停止展开，登记 `{ path, directory: true, truncated: true }`，不会再整目录读入或复制。
- 文件超过流式阈值时用流式读取计算 SHA-256 并记录 `streamed: true`，不把整个文件读入内存。
- 日志文件默认登记为 artifact；`logArtifacts=false` 或 `--no-log-artifacts` 时只保留 `checks/*.log` 与 `checks[].log`。
- `pfk init` 会把 `.task/` 与证据图片/HTML 规则补进 `.gitignore`（`--no-evidence-ignore` 跳过）。

## manifest.json（v2）

```json
{
  "schema_version": 2,
  "run_id": "20261223-015308-framework",
  "git_sha": "<提交 SHA>",
  "source_tree_sha": "<忽略证据/文档路径后的源码树 SHA-256>",
  "config_sha256": "<verify.config.json 原文 SHA-256>",
  "cached": false,
  "doctor_check_count": 6,
  "branch": "agent/example",
  "worktreeClean": true,
  "feature": "framework",
  "command": "pfk verify run --feature framework",
  "finish_condition_sha256": "<sha256(完整 finishCondition 文本)>",
  "finish_condition_ref": "verify.config.json#features.framework.finishCondition",
  "note": null,
  "started_at": "...",
  "ended_at": "...",
  "durationMs": 12345,
  "exit_code": 0,
  "verdict": "pass",
  "checks": [
    {
      "name": "build: 构建轻量启动器",
      "status": "pass",
      "durationMs": 214,
      "stages": [{ "name": "编译", "status": "pass", "durationMs": 10, "detail": "" }]
    }
  ],
  "artifacts": [
    { "path": "dist/bin/pfk", "sha256": "...", "bytes": 1200, "size": 1200, "evidence": ".task/evidence/<run-id>/artifacts/dist/bin/pfk" }
  ],
  "artifact_policy": {
    "max_files_per_directory": 50,
    "max_bytes_per_directory": 52428800,
    "stream_hash_threshold_bytes": 1048576,
    "log_artifacts": true
  },
  "summary": ".task/evidence/<run-id>/summary.md"
}
```

- v2 的通过 check 只保留 `{ name, status, durationMs }`（有 `stages` 时保留；cached 命中另标 `cached: true`），失败 check 另含 `excerpt`（最多 800 字符）、`exitCode`、`log`；`status` 可为 `pass`、`fail`、`skip`。
- 旧版 `schema_version: 1` 的 manifest 仍然可读；`latest`、`context`、`prune` 兼容旧 manifest。
- 完成门槛要求 `manifest.git_sha` 等于当前提交且工作区干净；没有 `verdict=pass` 的 manifest 不得报完成。
- 收到 SIGINT/SIGTERM 时终止检查进程树并写入 fail manifest，退出码 130/143；manifest 同时保留 `git_sha` 与 `error`。

## 计划、缓存与复用（R2）

- `pfk verify plan [--changed] [--base <ref>] [--head <ref>] [--check] [--json] [--root <dir>]`：输出 `changed`、`base`/`head`、`paths`、`features`、`fallbackAll`、`ignored`、`unmatched`、`config_sha256`、`source_tree_sha`、`unmappedFeatures`、`rules`、`drift` 与 `problems`。`--check` 在配置漂移、未映射 feature、未匹配路径回退或没有可比较 manifest 时 exit 1；坏 base 或非法参数 exit 2。
- 指纹：`source_tree_sha` 是 HEAD 树忽略 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md` 与 `paths.ignore` 后的源码指纹；`config_sha256` 是 `verify.config.json` 原文 SHA-256。manifest 同时记录当前 `git_sha`、`source_tree_sha` 与 `config_sha256`。
- `--cache`（opt-in 内容寻址缓存）：key/components 含 feature、检查定义摘要（run/timeout/needs/group）、feature `env` 摘要、平台/架构/Node/`pfk` 版本、`config_sha256`、`inputs_globs` 与匹配文件摘要（未声明 inputs 时为全部受跟踪文件，排除 `.task/**`）、lockfile 摘要。只缓存 pass 到 `.task/cache/v1/<key>.json`；命中时校验来源 manifest 为未缓存 pass、`config_sha256`/`run_id` 匹配且声明 artifact 与来源日志存在；命中 checks 标 `cached: true`，manifest `cache.mode/cache.hit/cache.key/cache.source_manifest/cache.components` 可核对命中原因。任一输入/env/lockfile/artifact/来源 manifest 变化均 miss 并重跑；普通 `run` 永不使用缓存。
- `--reuse`：扫描既有无缓存 pass manifest，要求 `source_tree_sha` 与 `config_sha256` 均与当前一致；命中时 `git_sha` 为新提交、`source_tree_sha` 不变、checks 标 `cached: true` 并引用来源 manifest。代码或配置变化必须重跑。
- cached 命中（`--cache` 或 `--reuse`）且未传 `--allow-cached` 时写 `cached: true`、`verdict: inconclusive`（exit 2）；显式 `--allow-cached` 才给 pass。`--cache` 与 `--reuse` 互斥，`--allow-cached` 只能与二者之一同用。最终交付完成证据仍应使用普通 `run` 的真实非 cached pass。
- `pfk init` 默认把 `.task/cache/` 加入 `.gitignore`；CI 可用 `actions/cache@v4` 持久化 `.task/cache`（key 含 `runner.os` 与 `package-lock.json`/`verify.config.json` 哈希），不污染工作区。

## 一次 `verify run` 写出什么

```
.task/evidence/<run-id>/manifest.json
.task/evidence/<run-id>/summary.md
.task/evidence/<run-id>/doctor.json
.task/evidence/<run-id>/checks/<NN>-<name>.log
.task/evidence/<run-id>/artifacts/<declared-artifact>
.task/verify/latest.json
.task/decisions.tsv
.task/cache/v1/<key>.json
```

- `summary.md`：run 信息、finish condition 全文、checks 表、阶段结果与 artifacts。
- `latest.json`：最近一次运行的 `run_id`、`feature`、`git_sha`、`manifest`、`summary`、`verdict`、`exit_code` 与 `at`。
- `decisions.tsv`：表头固定为 `run_id	feature	git_sha	verdict	manifest	note`，每次运行自动追加一行，不要手改表头。
- 每个 check 的完整输出在 `checks/`，默认登记为 artifacts；声明的 artifacts 复制到 `artifacts/`。

## `latest`、`prune` 与 `context`

- `pfk verify latest` 默认 brief：run、verdict、git_sha、manifest 路径、pass/fail/skip 计数与非通过 check 摘要。`--full` 输出全量；旧 `--brief` 仍接受。
- `pfk verify latest --json` 默认输出 brief 结构（`run_id`、`feature`、`verdict`、`exit_code`、`git_sha`、`worktreeClean`、`manifest`、`summary`、`at`、`finish_condition_sha256`、`finish_condition_ref`、checks 计数、`failed` 数组）；`--json --full` 输出完整 manifest 信息。
- `pfk verify prune [--keep N] [--dry-run] [--json] [--root <dir>]`：`--keep` 默认 10，保留最近 N 次运行、`.task/verify/latest.json` 指向的运行与最近一次 pass；输出单行 `pruned ...`，`--json` 含 `deleted`、`kept`、`protected`、`reclaimed_bytes`。
- `pfk context [--type code|ui|docs|all] [--json] [--root <dir>]`：默认 `code`。输出 `AGENTS.md` 全文、相关 `SKILL.md`（`code`：verify/no-comment-lint/state-machine-evidence；`ui`：verify/no-comment-lint/ui-evidence；`docs`：verify/no-comment-lint；`all`：全部 4 个；均不读取 references）、配置摘要（`schema_version`、`doctor.lint`、`budgets`、各 feature 的 check 名/路径/`logArtifacts`、finish condition hash）与最新 manifest digest（`run_id`/`feature`/`verdict`/`git_sha`/`worktreeClean`/finish hash/checks 计数/失败项 `excerpt`/`log`）。

## `pfk verify run` 终端输出

- 默认输出省 Token 的 x/y 摘要，`stdout` 总量上限 4KB，按优先级保留失败/跳过/阶段/artifacts/收尾摘要，进度行按剩余预算填充，超出时省略较早进度行并提示。
- 摘要元素：`▶ <check>: <命令截断>`、`doctor: x/y 通过`（只额外打印失败项单行）、失败项 `FAIL <name> — exit N/超时 Ns/被信号中断: <错误行> @ <位置> [log: ...]`、`SKIP <name> — <原因>`、`阶段：x/y 通过；失败阶段：...`、最终 `checks: x/y 通过 · A 失败 · B 跳过; artifacts: N`（不含 doctor，`y` 只统计已产出结果的 feature checks——failFast 或中断时未启动的 check 不记入，含已执行的 artifacts 与运行后工作区检查）。
- 失败行优先最后一个带位置的错误行并附可打开的日志路径，过滤 npm/Yarn 包装行与汇总行，位置提取忽略 URL，ESLint `行:列` 行回溯最近文件路径，超长位置保留尾部；doctor/artifacts/运行后工作区失败在默认摘要中折叠为单行。
- manifest 的失败 `detail`/`excerpt` 仍保留输出尾部与错误关键字行（最多 800 字符摘要，完整输出在日志）。
- `--verbose` 实时透传检查输出并逐项打印 `PASS`/`FAIL` 详情与截断提示（不受 4KB 摘要上限限制）；`--json` 时 stdout 只输出 manifest JSON（`--all`/`--changed` 输出数组）；`--ndjson` 输出逐行 JSON 事件流（`run_start`、`doctor_check`、`check_start`、`check_end`、`run_end`，与 `--json` 互斥）。
- 内存预览保留头尾（`PFK_VERIFY_HEAD_BYTES`/`PFK_VERIFY_TAIL_BYTES`，默认各 2MB），超过时在 detail 与 manifest `checks[]` 的 `truncated`/`omittedBytes` 标注省略字节数。
- 运行收尾会重新执行 `git status --porcelain`；检查过程留下未忽略的改动时追加 `工作区干净（运行后）` 失败 check，manifest 不会是 pass。
- 收到 SIGINT/SIGTERM 时终止检查的进程树（先 SIGTERM，宽限期后 SIGKILL；Windows 用 `taskkill /T`），执行 `cleanup` 后写入 fail manifest，分别以 130/143 退出；第二次信号立即结束进程。
- `run --all` 与 `run --changed` 依次运行选中的 feature，每个 feature 写自己的 manifest 与 latest；任一 feature 失败则整条命令非 0（含 inconclusive 为 2，信号中断为 130/143）。

默认终端摘要示例：

```
doctor: 6/6 通过
▶ 真实流程: node scripts/e2e.mjs
FAIL 真实流程 — exit 1: AssertionError: expected ok @ flow.mjs:12:5 [log: .task/evidence/<run-id>/checks/02-real-flow.log]
  阶段：1/2 通过；失败阶段：部署
SKIP 清理 — 依赖未通过: 真实流程
✘ 检查失败: 真实流程
manifest: .task/evidence/<run-id>/manifest.json
verdict: fail (exit 1)
checks: 1/3 通过 · 1 失败 · 1 跳过; artifacts: 4
```

## doctor 与退出码

- doctor 检查：Node ≥ 20.12、`git` 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint（`doctor.lint=false` 或 `--no-lint` 跳过）、工作区干净；配置了 `budgets` 时增加 `文档字节预算`。doctor 失败时 `run` 不执行任何 feature check，直接 `verdict=inconclusive`（exit 2）。
- 退出码：`0` 成功 / pass；`1` 发现注释、校验失败、检查失败或缺少证据；`2` 用法错误、配置非法或 verify inconclusive；信号中断为 130/143。
- `pfk verify list --json` 额外列出 feature `inputs`；
- `pfk verify list` 默认每行 `<feature>\t<finishCondition>`，`--json` 输出 `{ schema_version, features: [{ name, description, finish_condition, checks, execution, paths, stage_reports }] }`。
