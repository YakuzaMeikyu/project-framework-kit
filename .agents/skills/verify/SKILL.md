---
name: verify
description: "当需要按 verify.config.json 运行项目验证、写 finish condition 并取得 verdict=pass 的 manifest 证据时使用。覆盖 doctor、run、manifest、决策日志与完成门槛。"
---

# verify：项目验证与证据 manifest

`pfk verify` 先写可判定的 finish condition，再运行真实检查并写机读证据；只执行 `verify.config.json` 写明的检查，不自动新增验证项。

## 何时使用

改动前确定用户可见结果；声明完成或提交 PR 前必须取得 `verdict=pass` 的 manifest；环境不确定时先跑 doctor。

## 配置入口：verify.config.json

`schemaVersion` 支持 `1`/`2`；v2 增加 `paths`、`inputs`、check `needs`/`group`、feature `execution`/`logArtifacts`、`doctor`、`budgets`，未知字段拒绝。最小 v2：

```json
{
  "schemaVersion": 2,
  "doctor": { "lint": true },
  "features": {
    "flow": {
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "checks": [{ "name": "真实流程", "run": "node scripts/e2e.mjs" }],
      "inputs": ["src/**"],
      "artifacts": ["dist/app.js"]
    }
  }
}
```

- `finishCondition` 必填，不能是同义反复；manifest 只存 `finish_condition_sha256` 与 `finish_condition_ref`。
- `checks` 必填、1–100 项且 `name` 唯一，默认串行、首个失败即停；每项应驱动真实流程或产物，不能只做 typecheck/test 构建门。其余字段、artifact 上限与流式哈希见 [references/verify-detail.md](references/verify-detail.md)。

## 每轮流程

1. 写/确认 feature 的 `finishCondition`，把改动缩到一个可判定的切片。
2. 提交工作区后运行 `pfk verify doctor` 与 `pfk verify run --feature <name>`；也可 `run --all`、`run --changed --base/--head/--dry-run`、`pfk verify plan [--changed] [--check]`、`pfk verify list`。doctor 失败不执行检查，先修环境、配置、lint 或工作区。
3. 看结果：
   - `.task/evidence/<run-id>/manifest.json`：`schema_version`、`finish_condition_sha256`/`finish_condition_ref`、`git_sha`、`source_tree_sha`、`config_sha256`、`cached`、可选 `cache`、`doctor_check_count`、`worktreeClean`、`verdict`、`checks[]`、`artifacts[]`、`artifact_policy`；通过 check 只保留 `name`/`status`/`durationMs`（cached 命中另标 `cached: true`），失败 check 另含 `excerpt`/`exitCode`/`log`，有阶段保留 `stages`；旧 v1 manifest 仍可读。
   - `summary.md`、`.task/verify/latest.json`、`.task/decisions.tsv`；日志在 `checks/`，默认登记 artifacts（`logArtifacts:false`/`--no-log-artifacts` 关闭），声明 artifacts 复制到 `artifacts/`。
   - 默认终端是 ≤4KB 的省 Token x/y 摘要：`doctor: x/y 通过`、失败项单行 `FAIL ... [log: ...]`、`SKIP`、阶段汇总、`checks: x/y 通过 · A 失败 · B 跳过; artifacts: N`；`--verbose` 实时透传，`--json` 只输出 manifest JSON，`--ndjson` 输出事件流。细节见 references。
   - `pfk verify latest` 默认 brief；`--full` 输出全量，`--json` 取机读结果。
4. 裁决：exit 0=pass、1=fail、2=inconclusive（信号中断为 130/143）。`inconclusive` 先补观测、排环境，不许猜、不算完成。
5. 完成门槛：pass manifest 的 `git_sha` 必须是最终提交、工作区必须干净且不应是 cached 结果；提交或修改后重新运行。回复附 latest 指向的 manifest 路径、命令与关键 check。

## 路径计划、缓存与复用（R2）

- `pfk verify plan [--changed] [--check] [--json]` 输出 feature 选择、`config_sha256`/`source_tree_sha`、未映射 feature 与最近 manifest 漂移；`--check` 有问题时 exit 1。
- `--cache`key 含检查、feature `env`、平台/Node/`pfk`、`config_sha256`、`inputs` 与 lockfile 摘要；只缓存 pass 到 `.task/cache/v1/<key>.json`，manifest 标 `cached: true` 与来源 manifest，命中校验来源 manifest/日志/artifact；普通 `run` 不用缓存。
- `--reuse` 仅复用未缓存 pass 且源码树（忽略 `.task/**`、`docs/**`、`state-machine-evidence/**`、`README.md`、`paths.ignore`）与配置指纹未变的既有结果；代码或配置变化必须重跑。
- cached 命中未传 `--allow-cached` 时 `verdict: inconclusive`（exit 2），显式 `--allow-cached` 才给 pass；最终证据仍用普通 `run` 的非 cached `pass`。`.task/cache/` 由 `pfk init` 忽略，CI 可用 `actions/cache` 持久化。

## 清理与上下文

- `pfk verify prune [--keep N] [--dry-run] [--json]`：默认保留最近 10 次、latest 指向的运行与最近一次 pass；输出 `pruned ...`，`--json` 含 deleted/kept/protected/reclaimed_bytes。
- `pfk context [--type code|ui|docs|all] [--json]`：默认 `code`，输出 `AGENTS.md` 全文、相关 `SKILL.md`、配置摘要与最新 manifest digest。

## doctor 检查项

Node ≥ 20.12、git 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint（`doctor.lint=false` 或 `--no-lint` 跳过）、工作区干净；配置了 `budgets` 时另查 `文档字节预算`。任何失败都没有 pass 资格。

## 规则

- 不得放宽 finish condition 来迎合证据；不得跳过、注释掉或伪造 check。
- 工程边界与约束用架构、类型、lint、测试或运行时检查固化，不要靠注释说明。
- 一轮验证只跑配置里已写明的 checks；需要新验证项时由用户明确决定后再改 `verify.config.json`。
- 不在 manifest、日志、artifact 里写入明文 token、私钥或密码。
