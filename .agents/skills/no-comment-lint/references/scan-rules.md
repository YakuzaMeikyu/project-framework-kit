# no-comment-lint 扫描规则与修复细节

本文件是 `.agents/skills/no-comment-lint/SKILL.md` 的详细参考：扫描范围、文件清单、输出格式与固化方式。

## 扫描范围

- `.ts` / `.tsx` / `.js` / `.jsx` / `.mjs` / `.cjs` / `.mts` / `.cts`：TypeScript AST 的行注释与块注释（TSX/JSX 按对应脚本类型解析，字符串与 JSX 文本中的 `//`、`/*` 不算注释）。
- `.yaml` / `.yml`：YAML 注释（含文档与节点上的 comment）。
- `.sh`：`#` 注释；第一行 shebang `#!` 例外。
- `.css`：`/* ... */`。
- `Dockerfile`、`.gitignore`、`.dockerignore`：以 `#` 开头的行。
- Markdown 不扫描（标题与文档说明是内容，不是代码注释）。

## 文件清单

来自 `git ls-files -z --cached --others --exclude-standard`；不是 git 仓库时回退为遍历目录（跳过 `.git`、`node_modules`、`dist`、`.task`、`build`、`coverage`、`out` 等）。它同时覆盖已跟踪与未忽略文件，不依赖额外忽略规则。

## 输出与退出码

- 每条 finding 输出 `file:line:column [kind] "sample"`。
- 失败时输出 `no-comment lint failed: N comment finding(s)` 并 exit 1。
- 通过时输出 `no-comment lint passed: N files scanned`。
- `--json` 输出 `{ ok, root, scanned, findings[] }`。
- 该检查内嵌在 `pfk verify doctor` 中；存在任何注释都会让 verify 以 exit 2 / inconclusive 停下（除非 doctor.lint=false 或 `--no-lint`）。

## 修复与固化

1. 直接删除解释性注释；代码应通过命名、类型与小函数自解释。
2. 如果注释在约束某个不能改的约定，把约束变成可执行检查：类型、运行时校验、测试或 lint 报错文案，然后删除注释。
3. 不得添加忽略规则、`@ts-ignore`、`eslint-disable` 或在扫描范围外绕过检查。
4. 修完重新运行 `pfk lint`，并在最终 `pfk verify run` 里重新取得 pass manifest。
