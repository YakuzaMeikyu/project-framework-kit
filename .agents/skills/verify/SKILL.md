---
name: verify
description: "当需要按 verify.config.json 运行项目验证、写 finish condition 并取得 verdict=pass 的 manifest 证据时使用。覆盖 doctor、run、manifest、决策日志与完成门槛。"
---

# verify：项目验证与证据 manifest

`pfk verify` 把「先写可判定的 finish condition，再运行真实检查，最后写可机读证据」固化成一套流程。它只执行 `verify.config.json` 里已经写明的检查，不根据进度或本 skill 自动新增验证项。

## 何时使用

- 改动项目代码、配置、文档之前：先确定本次要证明的用户可见结果。
- 声明完成或提交 PR 之前：必须取得 `verdict=pass` 的 manifest。
- 环境或配置不确定时：先跑 doctor。

## 配置入口：verify.config.json

在仓库根目录维护，`schemaVersion` 支持 `1` 与 `2`（v2 向后兼容 v1；v1 仍接受 `stageReports`，`paths`、`inputs`、check 级 `needs`/`group`、feature 级 `execution`、`doctor` 仅 v2 允许；未知字段始终拒绝）：

```json
{
  "schemaVersion": 2,
  "doctor": { "lint": true },
  "paths": {
    "ignore": ["docs/**", "README.md"],
    "rules": [{ "pattern": "shared/**", "features": ["http-git", "unit"] }],
    "baseRefs": ["origin/main", "main"]
  },
  "features": {
    "http-git": {
      "description": "映射端口 HTTP Git 主流程",
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "checks": [
        { "name": "构建", "run": "npm run build", "timeoutSeconds": 300, "group": "heavy" },
        { "name": "真实流程", "run": "node scripts/e2e.mjs", "needs": ["构建"], "group": "heavy" },
        { "name": "独立检查", "run": "node scripts/lint.mjs" }
      ],
      "execution": { "maxParallel": 2, "failFast": false },
      "paths": ["src/**", "scripts/**"],
      "inputs": ["src/**", "scripts/**", "package-lock.json"],
      "stageReports": [".task/http-git/report.json"],
      "artifacts": ["dist/app.js", ".task/http-git/report.json"],
      "env": { "APP_BASE": "http://127.0.0.1:8091" },
      "redact": ["replace-with-secret-literal"],
      "cleanup": "node scripts/cleanup.mjs"
    }
  }
}
```

- `finishCondition`（必填）：一句可观察、可运行、可判定的完成条件，写进 manifest，不能是「测试通过」之类的同义反复。
- `checks`（必填，1–100 项）：在仓库根目录用 shell 执行；每项必须有唯一的 `name`；`timeoutSeconds` 默认 300。默认串行（`maxParallel=1`）、首个失败即停（`failFast=true`），与旧版行为一致。检查应驱动真实用户流程或真实产物，不能只做 typecheck/test 这类构建门。超时先向检查进程树发送 SIGTERM，宽限期（`PFK_VERIFY_KILL_GRACE_MS`，默认 10000ms）后仍未退出再 SIGKILL，并把这些终止步骤写入检查日志与失败 detail。
- check 级 `needs`（v2，可选）：依赖的其他 check 名称，构成 DAG（未知名称、自依赖、重复与环在配置校验时拒绝）；依赖失败或被跳过时下游状态为 `skip`，`detail` 标出阻塞依赖。
- check 级 `group`（v2，可选）：同组 check 互斥，不会同时运行。
- feature 级 `execution`（v2，可选）：`maxParallel`（1–32，默认 1）限制并发 check 数；`failFast`（默认 true）在任一失败后不再启动无关 check，`false` 跑完所有可运行 check，整体 `verdict` 仍由任一失败决定。并发需 opt-in，涉及共享 Docker/端口/CPU 的 check 应设同 `group` 或资源隔离。
- `stageReports`（可选，v1/v2）：check 结束后读取 mtime 不早于该 check 开始的声明报告，兼容 `{ steps: [{ name, status, durationMs, detail }] }` 与 `{ checks: [{ name, ok, durationMs, detail }] }`；阶段写入 manifest `checks[].stages`，终端输出 `阶段：x/y 通过；失败阶段：...`，`summary.md` 附阶段表。同一报告只归属第一个读取到它的 check。
- `paths`（v2，可选）：`--changed` / `verify plan --changed` 的路径映射。`ignore` 不触发任何 feature 且参与 `source_tree_sha` 忽略；`rules` 映射到已声明的 feature；feature 级 `paths` 等价于把模式映射到该 feature；未匹配任何规则的非忽略路径保守回退为全部 feature；未配置任何映射时同样回退全部。`baseRefs` 是未传 `--base` 时依次尝试的基线（默认 `wechat/main`、`origin/main`、`main`），通配符语法为 `**`、`*`、`?`。
- `inputs`（v2，可选）：`--cache` 的声明输入 globs（仓库内相对通配符）。缓存 key 计入匹配的受跟踪文件摘要；未声明时保守使用全部受跟踪文件（排除 `.task/**`）；声明后匹配不到文件则跳过缓存并真实运行。lockfile 摘要始终额外计入。
- `doctor`（v2，可选）：`lint=false` 时 doctor 与 run 跳过 `no-comment lint` 检查；单次命令也可用 `--no-lint`。
- `artifacts`（可选）：声明验证产生或必须存在的证据文件/目录（仓库内相对路径）；缺失会让本次运行 fail 并在 `artifacts` 记录 `{ path, missing: true }`，存在的文件复制到 `.task/evidence/<run-id>/artifacts/<path>`，按 `path`、`sha256`、`bytes`、`size`、`evidence` 写入 manifest。
- `env`（可选）：追加给 checks 的环境变量；runner 还会注入 `PFK_VERIFY_RUN_ID`、`PFK_VERIFY_FEATURE`、`PFK_VERIFY_ROOT`、`PFK_VERIFY_EVIDENCE_DIR`。
- `redact`（可选）：日志、check detail、错误、阶段名称/明细与 manifest 中出现这些字面量时替换为 `***`；不要把 token 写进配置，优先由检查脚本自己脱敏。
- `cleanup`（可选）：一次运行结束（pass、fail、超时或收到信号）后执行的 shell 清理钩子，用于释放临时资源；超时时间由 `PFK_VERIFY_CLEANUP_TIMEOUT_SECONDS` 控制（默认 30s），输出写入 `cleanup.log` 并登记为 artifact，非 0 退出只告警、不改变 verdict。
- 运行收尾会重新执行 `git status --porcelain`：如果检查过程留下未忽略的改动，追加名为 `工作区干净（运行后）` 的失败 check，manifest 不会是 pass。`pfk init` 会把 `.task/`、`.task/cache/` 与证据图片/HTML 规则补进 `.gitignore`（`--no-evidence-ignore` 跳过）。
- 收到 SIGINT/SIGTERM 时，runner 终止检查的进程树（先 SIGTERM，宽限期后 SIGKILL；Windows 用 `taskkill /T`），写入 fail manifest 后分别以 130/143 退出；第二次信号立即结束进程。

## 每轮流程

1. 写 finish condition：改成 `verify.config.json` 里对应 feature 的 `finishCondition`（或确认已有）。
2. 最小改动：把改动缩到一个可判定的切片。
3. 提交工作区（自己的改动）后运行：

   ```bash
   pfk verify doctor
   pfk verify run --feature <name>
   ```

   也可以 `pfk verify run --all` 跑全部 feature，或用 `pfk verify run --changed [--base <ref>] [--head <ref>] [--dry-run]` 按 `paths` 映射只跑受影响的 feature（`--dry-run` 先看选择结果）；`pfk verify plan [--changed] [--base <ref>] [--head <ref>] [--check] [--json]` 查看选择计划、`config_sha256`/`source_tree_sha`、未映射 feature 与配置漂移（`--check` 有问题时 exit 1）；`pfk verify list` 列出 feature 与 finish condition。doctor 失败（exit 2）不会执行 feature 检查；先修环境、配置、lint 或工作区。

4. 看结果：
   - `.task/evidence/<run-id>/manifest.json`：`run_id`、`git_sha`、`source_tree_sha`、`config_sha256`、`cached`、可选 `cache`、`doctor_check_count`、`branch`、`worktreeClean`、`feature`、`command`、`finish_condition`、`note`、`started_at`/`ended_at`、`durationMs`、`exit_code`、`verdict`、`checks[]`（`name`/`status`/`detail`/`startedAt`/`durationMs`/`exitCode`/`signal`/`log`/`stages`，可选 `truncated`/`omittedBytes`/`cached`）、`artifacts[]`、`summary`、`error`。`status` 可为 `pass`、`fail`、`skip`。
   - `.task/evidence/<run-id>/summary.md`：人读报告，含 run 信息、finish condition、checks 表、阶段结果与 artifacts。
   - `.task/verify/latest.json`：最近一次运行的 manifest 摘要（含 `summary` 与 `at`）。
   - `.task/decisions.tsv`：每次运行自动追加一行（`run_id`、`feature`、`git_sha`、`verdict`、`manifest`、`note`），不要手改表头。
   - 每个 check 的完整输出在 `.task/evidence/<run-id>/checks/`，并自动登记为 artifacts；声明的 artifacts 复制到 `.task/evidence/<run-id>/artifacts/`；`--cache` 的 pass 条目在 `.task/cache/v1/<key>.json`（默认 `.task/` 忽略，`.task/cache/` 亦可单独忽略）。
   - 默认终端在运行结束时输出省 Token 的 x/y 摘要（stdout 总量上限 4KB，失败/跳过/阶段/artifacts/收尾摘要优先，进度行按剩余预算填充，超出时省略较早进度行并提示）：`▶` 起止行（命令截断）、`doctor: x/y 通过`（只额外打印失败项单行）、失败项单行 `FAIL <name> — exit N/超时 Ns/被信号中断: <错误行> @ <位置> [log: ...]`、`SKIP` 行、阶段汇总与最终 `checks: x/y 通过 · A 失败 · B 跳过; artifacts: N`（不含 doctor，`y` 只统计已产出结果的 feature checks——failFast/中断时未启动的不计入，含已执行的 artifacts 与运行后工作区检查）；失败行优先最后一个带位置的错误行并附可打开的日志路径，过滤 npm/Yarn 包装行与汇总行，位置提取忽略 URL，超长位置保留尾部；manifest 的失败 detail 仍保留输出尾部与错误关键字行（最多 800 字符摘要，完整输出在日志）。加 `--verbose` 时实时透传检查输出并逐项打印 `PASS`/`FAIL` 详情与截断提示；`--json` 时只输出 manifest JSON（`--all`/`--changed` 为数组）；`--ndjson` 输出逐行事件流（`run_start`、`doctor_check`、`check_start`、`check_end`、`run_end`）。完整日志始终落盘；内存摘要只保留头尾（可用 `PFK_VERIFY_HEAD_BYTES`/`PFK_VERIFY_TAIL_BYTES` 调整，默认各 2MB），超出时在 detail 与 manifest 标注省略字节数。
   - `pfk verify latest` 看默认详情，`pfk verify latest --brief` 看精简摘要，`pfk verify latest --json` 取机读结果。
5. 裁决：exit 0=pass、1=fail、2=inconclusive（被信号中断为 130/143 且 verdict=fail）。`fail` 修一次再测或回退；`inconclusive` 先补观测、排环境，不许猜、不算完成。
6. 完成门槛：pass manifest 的 `git_sha` 必须是最终提交，工作区必须干净，且不应是 cached 结果；提交或修改后重新运行。回复附 `.task/verify/latest.json` 指向的 manifest 路径、命令与关键 check。

## 路径计划、缓存与复用（R2）

- `source_tree_sha` 是 HEAD 树忽略 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md` 与 `paths.ignore` 后的源码指纹；`config_sha256` 是 `verify.config.json` 原文摘要。只补这些忽略路径时 `--reuse` 可复用既有未缓存 pass（checks 标 `cached: true`，日志复制进新证据目录并引用来源 manifest）；代码或配置变化必须重跑。
- `--cache` 是 opt-in 内容寻址缓存：key 含检查定义摘要、feature `env`、平台/架构/Node/`pfk` 版本、`config_sha256`、`inputs` 匹配文件摘要与 lockfile 摘要；只缓存 pass；命中时引用来源 manifest 并校验其仍为未缓存 pass、日志与声明 artifact 存在，否则 miss 重跑。
- cached 结果（`--cache` 或 `--reuse` 命中）默认写 `verdict: inconclusive`（exit 2）；只有显式 `--allow-cached` 才给 pass。最终交付完成证据仍应使用普通 `pfk verify run --feature <name>` 的真实非 cached `verdict=pass`。
- CI 可用 `actions/cache` 持久化 `.task/cache`（不污染工作区），`.task/cache/` 由 `pfk init` 加入 `.gitignore`。

## doctor 检查项

`pfk verify doctor` 检查：Node 版本、git 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint（`doctor.lint=false` 或 `--no-lint` 跳过）、工作区干净。任何一项失败都没有 pass 资格。

## 规则

- 不得放宽 finish condition 来迎合证据；不得跳过、注释掉或伪造 check。
- 工程边界与约束用架构、类型、lint、测试或运行时检查固化，不要靠注释说明。
- 一轮验证只跑配置里已写明的 checks；需要新验证项时，由用户明确决定后再改 `verify.config.json`。
- 不在 manifest、日志、artifact 里写入明文 token、私钥或密码。
