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

在仓库根目录维护，`schemaVersion` 固定为 `1`：

```json
{
  "schemaVersion": 1,
  "features": {
    "http-git": {
      "description": "映射端口 HTTP Git 主流程",
      "finishCondition": "一句可观察、可运行、可判定的完成条件",
      "checks": [
        { "name": "构建", "run": "npm run build", "timeoutSeconds": 300 },
        { "name": "真实流程", "run": "node scripts/e2e.mjs" }
      ],
      "artifacts": ["dist/app.js", ".task/e2e/report.json"],
      "env": { "APP_BASE": "http://127.0.0.1:8091" },
      "redact": ["replace-with-secret-literal"],
      "cleanup": "node scripts/cleanup.mjs"
    }
  }
}
```

- `finishCondition`（必填）：一句可观察、可运行、可判定的完成条件，写进 manifest，不能是「测试通过」之类的同义反复。
- `checks`（必填，1–100 项）：按顺序在仓库根目录用 shell 执行；任一项非 0 退出或超时即停，verdict=fail（exit 1）。每项必须有唯一的 `name`；`timeoutSeconds` 默认 300。检查应驱动真实用户流程或真实产物，不能只做 typecheck/test 这类构建门。超时先向检查进程树发送 SIGTERM，宽限期（`PFK_VERIFY_KILL_GRACE_MS`，默认 10000ms）后仍未退出再 SIGKILL，并把这些终止步骤写入检查日志与失败 detail。
- `artifacts`（可选）：声明验证产生或必须存在的证据文件/目录（仓库内相对路径）；缺失会让本次运行 fail，存在的文件按相对路径、SHA-256、bytes 写入 manifest。
- `env`（可选）：追加给 checks 的环境变量；runner 还会注入 `PFK_VERIFY_RUN_ID`、`PFK_VERIFY_FEATURE`、`PFK_VERIFY_ROOT`、`PFK_VERIFY_EVIDENCE_DIR`。
- `redact`（可选）：日志与 check detail 中出现这些字面量时替换为 `***`；不要把 token 写进配置，优先由检查脚本自己脱敏。
- `cleanup`（可选）：一次运行结束（pass、fail、超时或收到信号）后执行的 shell 清理钩子，用于释放临时资源；超时时间由 `PFK_VERIFY_CLEANUP_TIMEOUT_SECONDS` 控制（默认 30s），输出写入 `cleanup.log` 并登记为 artifact，非 0 退出只告警、不改变 verdict。
- 运行收尾会重新执行 `git status --porcelain`：如果检查过程留下未忽略的改动，追加名为 `工作区干净（运行后）` 的失败 check，manifest 不会是 pass。`pfk init` 会把 `.task/` 与证据图片/HTML 规则补进 `.gitignore`（`--no-evidence-ignore` 跳过）。
- 收到 SIGINT/SIGTERM 时，runner 终止当前检查的进程树（先 SIGTERM，宽限期后 SIGKILL；Windows 用 `taskkill /T`），写入 fail manifest 后分别以 130/143 退出；第二次信号立即结束进程。

## 每轮流程

1. 写 finish condition：改成 `verify.config.json` 里对应 feature 的 `finishCondition`（或确认已有）。
2. 最小改动：把改动缩到一个可判定的切片。
3. 提交工作区（自己的改动）后运行：

   ```bash
   pfk verify doctor
   pfk verify run --feature <name>
   ```

   doctor 失败（exit 2）不会执行 feature 检查；先修环境、配置、lint 或工作区。
4. 看结果：
   - `.task/evidence/<run-id>/manifest.json`：`run_id`、`git_sha`、`feature`、`command`、`finish_condition`、`started_at`/`ended_at`、`exit_code`、`verdict`、`checks[]`、`artifacts[]`（`path`/`sha256`/`bytes`）。
   - `.task/verify/latest.json`：最近一次运行的 manifest 路径与 verdict。
   - `.task/decisions.tsv`：每次运行自动追加一行（`run_id`、`feature`、`git_sha`、`verdict`、`manifest`、`note`），不要手改表头。
   - 每个 check 的完整输出在 `.task/evidence/<run-id>/checks/`，并自动登记为 artifacts。
   - 默认终端只按 check 输出摘要；失败 detail 取输出尾部与错误关键字行。加 `--verbose` 时实时透传检查输出（`--json` 时仍只输出 manifest JSON）。完整日志始终落盘；内存摘要只保留头尾（可用 `PFK_VERIFY_HEAD_BYTES`/`PFK_VERIFY_TAIL_BYTES` 调整，默认各 2MB），超出时在 detail 与摘要标注省略字节数。
5. 裁决：exit 0=pass、1=fail、2=inconclusive（被信号中断为 130/143 且 verdict=fail）。`fail` 修一次再测或回退；`inconclusive` 先补观测、排环境，不许猜、不算完成。
6. 完成门槛：pass manifest 的 `git_sha` 必须是最终提交，工作区必须干净；提交或修改后重新运行。回复附 `.task/verify/latest.json` 指向的 manifest 路径、命令与关键 check。

## doctor 检查项

`pfk verify doctor` 检查：Node 版本、git 可用、当前目录是 git 工作树顶层、`verify.config.json` 合法、no-comment lint、工作区干净。任何一项失败都没有 pass 资格。

## 规则

- 不得放宽 finish condition 来迎合证据；不得跳过、注释掉或伪造 check。
- 工程边界与约束用架构、类型、lint、测试或运行时检查固化，不要靠注释说明。
- 一轮验证只跑配置里已写明的 checks；需要新验证项时，由用户明确决定后再改 `verify.config.json`。
- 不在 manifest、日志、artifact 里写入明文 token、私钥或密码。
