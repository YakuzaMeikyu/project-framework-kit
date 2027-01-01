# r3-token-budget

状态机验收证据（人类审核材料，不是审批结论）。

- 验收类型：feature；定义 id：`r3-token-budget`；ref：PR #19
- 基线提交：`379eb7a`；改动代码提交：`e856934`；证据随本 PR 后续提交入库
- 定义：`acceptance.yaml`（27368 bytes，SHA-256 `d26f6fe50bb1871c9c5e12eed0838b0c1e720c4ae8a4a9b0da22cd1d8c0ddf04`）
- 证据记录：`evidence.json`（5438 bytes，SHA-256 `2ea4e90d214a346d5b5c537db3c3a6e7dec896db3a25846c0721422175c23915`）
- PR 附件（PNG/SVG，GitHub 托管，不提交进 git）：[PR #19 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/19#issuecomment-8283311207)

## 状态机图

- `verify-r3-lifecycle`（16 状态 / 26 迁移，verify run 生命周期：doctor、checks、artifact 策略、manifest v2、latest 与退出码）：R3 verify 主流程：doctor 校验配置、lint、文档预算与工作区，失败以 exit 2 inconclusive 结束；feature checks 后按 artifact 策略收集证据，manifest v2 对 pass 精简、对 fail 保留 excerpt，随后 latest 默认 brief、--full 全量并兼容旧 manifest，最终返回 0/1/2。
  - PNG：9276×2444，1009692 bytes，SHA-256 `8281412c9de592144a9fe367e91466e537dc077ac5372ad7943eee32c38cfce5`
  - SVG：4638×1222，32420 bytes，SHA-256 `7c760fc157c05a3154411f851ccf3eb502aafbb7e468256022ceb45e3f0cb4f2`
- `verify-prune-context`（13 状态 / 17 迁移，verify prune 与 context：证据保留策略与按工单类型裁剪上下文）：prune 扫描 .task/evidence，保护最近 N 个 run、latest 指向的 run 与最近一个 pass，删除其余目录并统计回收字节；context 按 code/ui/docs/all 选择内置 skill，拼接 AGENTS、verify.config.json 摘要与最新 manifest digest，以裁剪子 agent 上下文。
  - PNG：4388×2482，585609 bytes，SHA-256 `cfb6ea6e95992ca47efff0ce2cfa84304ac4866099ec681d61503371ef0b4a7b`
  - SVG：2194×1241，23180 bytes，SHA-256 `5ad720610a36f75e52f297098de0c7f4ae1ecf20e97f4e0c2308e4c67698f9fe`
- `evidence-capture`（14 状态 / 20 迁移，pfk evidence capture：旗标校验、可选采集、finally 回收与退出码）：capture 先校验 URL、目录与旗标依赖，错误以 exit 2 结束；通过后启动 Xvfb 与 Chrome 会话，按 steps、shot、record、gif 顺序执行可选采集；任一操作异常仍进入 finally 回收会话，按残留进程与 profile 清理结果返回 0/1。
  - PNG：9046×2146，809298 bytes，SHA-256 `4b35d15761b75dd4ff8e15cd3b2bd165345a010fdb23dcbd6a109963fd90b380`
  - SVG：4523×1073，26869 bytes，SHA-256 `ec392abc8cd7aaf53d217a5cd999b7dec7a194a094dbb6e04faf2745ec2986c9`
- `state-machine-fragments`（16 状态 / 16 迁移，pfk state-machine：fragments 合并、图校验、validate/render 与 digest）：acceptance.yaml 先解析 YAML/JSON 并做严格 schema 校验（允许 fragments、拒绝未知字段），再按引用顺序合并片段并校验数量上限，最后做图可达性与重复校验；validate 通过退出 0，render 生成 SVG、PNG、evidence.json、验收页与画廊，--json 只输出紧凑 digest。
  - PNG：6166×2620，676216 bytes，SHA-256 `aecb0f9e38a04bdf9a27e1553a5dc1805b521aa587b190e0c543139003cf278c`
  - SVG：3083×1310，26191 bytes，SHA-256 `dbc60eaf69574e9810e1b9864cb101241afdad2bb712689d08f9187774178837`

PNG/SVG/HTML 由 `pfk state-machine render` 本地生成并被 `.gitignore` 忽略；仓库只提交 `acceptance.yaml`、`evidence.json` 与 `README.md`。
