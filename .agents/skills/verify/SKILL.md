---
name: verify
description: "当需要按 verify.config.json 运行项目验证、写 finish condition 并取得 verdict=pass 的 manifest 证据时使用。覆盖 doctor、run、manifest、决策日志与完成门槛。"
---

# verify：项目验证与证据 manifest

`pfk verify` 把「先写可判定的 finish condition，再运行真实检查，最后写可机读证据」固化成流程。它只执行 `verify.config.json` 里已经写明的检查，不根据进度或本 skill 自动新增验证项。

## 何时使用

改动前先确定要证明的用户可见结果；声明完成或提交 PR 前必须取得 `verdict=pass` 的 manifest；环境或配置不确定时先跑 doctor。

## 配置入口：verify.config.json

仓库根目录维护，`schemaVersion` 支持 `1`/`2`；v2 向后兼容 v1，`paths`、check `needs`/`group`、feature `execution`/`logArtifacts`、`doctor`、`budgets` 仅 v2，未知字段拒绝。最小 v2：

```json
{
  "schemaVersion": 2,
  "doctor": { "lint": true },
  "budgets": { "agents": 12000, "skills": 20000, "readme": 14336 },
  "features": {
    "flow": {
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "checks": [{ "name": "真实流程", "run": "node scripts/e2e.mjs" }],
      "artifacts": ["dist/app.js"]
    }
  }
}
```

- `finishCondition` 必填，不能是「测试通过」之类的同义反复；manifest 只存 `finish_condition_sha256`（完整文本的 SHA-256）与 `finish_condition_ref`（`verify.config.json#features.<feature>.finishCondition`）。
- `checks` 必填、1–100 项且 `name` 唯一，默认串行、首个失败即停；每项应驱动真实流程或产物，不能只做 typecheck/test 这类构建门。其余字段见 [references/verify-detail.md](references/verify-detail.md)。
- `budgets`（v2，字节，可选）：`agents`/`skills`/`readme` 限制 `AGENTS.md`、全部 `SKILL.md` 合计与 `README.md`；配置后 doctor 增加 `文档字节预算`。`logArtifacts`（v2，默认 true）与 `--no-log-artifacts` 控制日志 artifact；目录上限与流式 SHA-256 见 references。

## 每轮流程

1. 写/确认 feature 的 `finishCondition`，把改动缩到一个可判定的切片。
2. 提交工作区（自己的改动）后运行：

   ```bash
   pfk verify doctor
   pfk verify run --feature <name>
   ```

   也可 `pfk verify run --all`、`pfk verify run --changed [--base <ref>] [--head <ref>] [--dry-run]`（按 `paths` 映射选 feature）、`pfk verify list`。doctor 失败（exit 2）不执行 feature 检查，先修环境、配置、lint 或工作区。
3. 看结果：
   - `.task/evidence/<run-id>/manifest.json`（v2）：`schema_version`、`finish_condition_sha256`/`finish_condition_ref`、`run_id`、`git_sha`、`worktreeClean`、`verdict`、`checks[]`、`artifacts[]`、`artifact_policy` 等；通过 check 只保留 `name`/`status`/`durationMs`，失败 check 另含 `excerpt`（≤800 字符）/`exitCode`/`log`，有阶段保留 `stages`；旧 v1 manifest 仍可读。
   - `summary.md`、`.task/verify/latest.json`、`.task/decisions.tsv`（自动追加，不手改表头）；日志在 `checks/`，默认登记 artifacts（`logArtifacts:false`/`--no-log-artifacts` 关闭），声明 artifacts 复制到 `artifacts/`。
   - 默认终端是 ≤4KB 的省 Token x/y 摘要：`doctor: x/y 通过`、`FAIL <name> — exit N/超时 Ns/被信号中断: <错误行> @ <位置> [log: ...]`、`SKIP`、阶段汇总、`checks: x/y 通过 · A 失败 · B 跳过; artifacts: N`；`--verbose` 实时透传并逐项打印详情；`--json` 只输出 manifest JSON（`--all`/`--changed` 为数组）；`--ndjson` 输出逐行事件流（与 `--json` 互斥）。细节见 references。
   - `pfk verify latest` 默认 brief；`--full` 输出全量，`--json` 取机读结果，旧 `--brief` 仍接受。
4. 裁决：exit 0=pass、1=fail、2=inconclusive（信号中断为 130/143 且 verdict=fail）。`inconclusive` 先补观测、排环境，不许猜、不算完成。
5. 完成门槛：pass manifest 的 `git_sha` 必须是最终提交、工作区必须干净；提交或修改后重新运行。回复附 latest 指向的 manifest 路径、命令与关键 check。

## 清理与上下文

- `pfk verify prune [--keep N] [--dry-run] [--json]`：默认保留最近 10 次、latest 指向的运行与最近一次 pass；输出单行 `pruned ...`，`--json` 含 deleted/kept/protected/reclaimed_bytes，用于回收 `.task` 旧运行。
- `pfk context [--type code|ui|docs|all] [--json]`：默认 `code`，输出 `AGENTS.md` 全文、相关 `SKILL.md`（不读 references）、配置摘要与最新 manifest digest，减少工单上下文读取。

## doctor 检查项

Node ≥ 20.12、git 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint（`doctor.lint=false` 或 `--no-lint` 跳过）、工作区干净；配置了 `budgets` 时另查 `文档字节预算`。任何一项失败都没有 pass 资格。

## 规则

- 不得放宽 finish condition 来迎合证据；不得跳过、注释掉或伪造 check。
- 工程边界与约束用架构、类型、lint、测试或运行时检查固化，不要靠注释说明。
- 一轮验证只跑配置里已写明的 checks；需要新验证项时，由用户明确决定后再改 `verify.config.json`。
- 不在 manifest、日志、artifact 里写入明文 token、私钥或密码。
