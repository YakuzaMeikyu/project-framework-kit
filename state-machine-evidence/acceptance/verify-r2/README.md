# verify-r2 状态机验收证据

- 类型：feature
- 验收 ID：`verify-r2`
- 基线提交：`379eb7a`（main）
- 实现提交：`d471c7d`（`feat: 实施 ROADMAP R2 验证计划、内容寻址缓存与证据复用（v0.5.0）`）
- 版本：`v0.5.0`
- 定义：`state-machine-evidence/acceptance/verify-r2/acceptance.yaml`（37,614 bytes，SHA-256 `d9c989539da4f07460fa147d68e8e17faa08ac2172c446bc26c30812a4e173dc`）
- 证据记录：`state-machine-evidence/acceptance/verify-r2/evidence.json`（6,217 bytes，SHA-256 `703d29e7575d161bddfbfb821cd5ae7a642268a35dd59f9099e4e681eb667302`）
- 绘制方式：subagent 直接读取最终源码、测试与 diff 后编写定义并运行 `dist/bin/pfk state-machine render state-machine-evidence/acceptance/verify-r2/acceptance.yaml`
- PR 附件（PNG/SVG，不提交进 git）：[PR #20 证据评论](https://github.com/YakuzaMeikyu/project-framework-kit/pull/20#issuecomment-8283312233)

## 状态机图

| 图 | 状态/迁移 | PNG bytes | PNG 尺寸 | PNG SHA-256 | SVG bytes | SVG 尺寸 | SVG SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `plan-drift` | 15 / 17 | 835,706 | 9344×1900 | `8f238c7b4cd1c8271529e86ca3a12b03b616015ec0821359936df2f1b9c4dfe3` | 27,091 | 4672×950 | `94498797c4a57b78473bced6fff7ccd371035082d620aff3288fe4bdedc062cc` |
| `cache-flow` | 16 / 23 | 773,841 | 2618×4778 | `85689c8be103366f348d145d1e6efee78d88030da38e8d93674d3000150a7ec0` | 33,279 | 1309×2389 | `690d366fdce89eea1ab1d2cb1cd40714c25b8ab8b7851b036f39865707283e99` |
| `reuse-gate` | 13 / 17 | 652,669 | 2396×4404 | `a4b31519300f05bbc200ce0fbe3794e35e5bb75408ccd2471399c3751f46a523` | 27,080 | 1198×2202 | `55b5b08ba6af7b940bd692aa884d6a5fb4d597d54b162b388809fa58a57c0f00` |
| `init-ci-cache` | 15 / 16 | 588,300 | 6472×1884 | `b8f2c08fea13cabaa63bab463cf217490d78ec7e739f52eef4f07a7825a859bd` | 25,274 | 3236×942 | `9207a8bde01ac9f9f1e93baf556ddecccdc3bace28c5c7d06656dbfea62e4d33` |

覆盖内容：`verify plan` 路径选择/指纹/配置漂移与退出码、`--cache` key 组成/只缓存 pass/命中校验与 `--allow-cached` 门槛、`--reuse` 源码树与配置指纹复用/源码变化重跑、`pfk init` 忽略 `.task/cache/` 与 CI `actions/cache` 持久化。
