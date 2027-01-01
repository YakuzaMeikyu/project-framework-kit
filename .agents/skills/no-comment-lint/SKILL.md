---
name: no-comment-lint
description: "当需要运行 pfk lint 检查禁止注释规则、解释 findings，或把说明固化到架构/类型/lint/测试时使用。"
---

# no-comment-lint：禁止注释规则

代码、配置、脚本中不得有注释（shebang 除外）。这条规则由 `pfk lint` 扫描全部 git 跟踪与未忽略文件强制。

## 运行

```bash
pfk lint              # 当前仓库；发现注释 exit 1
pfk lint <path>       # 指定目录
pfk lint --json       # 机器可读：{ ok, root, scanned, findings[] }
```

- 每条 finding 为 `file:line:column [kind] "sample"`；失败输出 `no-comment lint failed: N comment finding(s)`（exit 1），通过输出 `no-comment lint passed: N files scanned`。
- 该检查已接入 `pfk verify doctor`；存在任何注释都会让 verify 以 exit 2 / inconclusive 停下（`doctor.lint=false` 或 `--no-lint` 跳过 doctor 检查，但提交仍须通过 `pfk lint`）。
- 扫描范围：TS/JS/TSX/JSX/MJS/CJS/MTS/CTS 的 AST 注释、YAML、Shell（shebang 例外）、CSS、`Dockerfile`、`.gitignore`、`.dockerignore`；Markdown 不扫描。细节见 [references/scan-rules.md](references/scan-rules.md)。

## 修复与固化

1. 直接删除解释性注释；代码应通过命名、类型与小函数自解释。
2. 约束不能改的约定时，把约束变成可执行检查（类型、运行时校验、测试或 lint 报错文案），然后删除注释。
3. 不得添加忽略规则、`@ts-ignore`、`eslint-disable` 或在扫描范围外绕过检查。
4. 修完重新运行 `pfk lint`，并在最终 `pfk verify run` 里重新取得 pass manifest。
