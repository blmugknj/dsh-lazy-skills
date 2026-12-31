# dsh-lazy-skills（中文说明）

独立 DeepSeek Harness 插件：把固定的 skill 目录压成短提示（78 个技能约 143 字符），并提供轻量 `skill_search` 按需发现技能；官方 `skill({ name })` 仍负责加载正文，`source.entries` 保持完整。

## 兼容性

- DSH `0.3.0-rc.4` + Deep PTC `2.9.9`：标准/PTC 模式已验证（含与 `dsh-lazy-tools-lite` 共存）。
- DSH `0.4.0-alpha.1` 标准模式：已用真实模型验证 `skill_search` → `skill`、显式 `/skill`、目录更新、重启后旧会话回填。
- `engines.dsh`: `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`。
- **上游限制**：Deep PTC `3.0.1` 自身只接受 `-rc.N`，在 `0.4.0-alpha.1` 上会被跳过（`deep-ptc` preset 不可用）；待 Deep PTC 上游更新后再验证 PTC 0.4 alpha。`dsh-lazy-tools-lite@0.2.2` 已支持 0.4 alpha，`0.2.1` 需先升级。

## 安装 / 升级 / 卸载

- 桌面端：**设置 → 插件 → 添加插件**，选择 npm 包或本地 checkout / tgz，重启 DSH。
- 命令行（已在隔离 profile 验证）：`dsh plugin --profile <profile> add dsh-lazy-skills`（例如 `--profile desktop`）；指定版本用 `dsh-lazy-skills@0.4.0`。
- 升级：再次执行 `dsh plugin --profile <profile> add dsh-lazy-skills@latest` 或通过插件设置更新，然后重启 DSH。
- 卸载：在设置 → 插件中禁用/卸载，或从 profile 的 `dependencies` 与 `dsh.profile.bundles` 移除 `dsh-lazy-skills`，然后重启。
- 配合 `dsh-lazy-tools-lite` 0.3.0+ 时无需手工配置，`skill_search` 会自动保持可见。旧版 0.2.x 才需要把 `skill_search` 加入其 `noDefer` 列表；因为写 `noDefer` 会整体替换预设，需同时保留 `defer: ['Defer(*)']` 和完整常驻名单（旧版 YAML 见 [README](./README.md#legacy-02x-manual-config)）。

## 配置

| 键 | 默认 | 说明 |
|---|---:|---|
| `enabled` | `true` | `false` 时不注册工具、不改写任何消息。 |
| `maxResults` | `8` | `skill_search` 默认返回条数（1–20）。 |
| `descriptionMaxLength` | `140` | 单条简介截断长度（20–500）。 |
| `searchTool` | `true` | `false` 时同时禁用目录压缩，避免提示不存在的工具。 |
| `debug` | `false` | 仅输出改写统计和错误摘要。 |

## 搜索与限制

- `skill_search` 支持 `queries`（最多 5 个）、`limit`（1–20）、`namePrefix`、`offset`（默认 0，范围钳制为 0–10000）；结果返回 `offset` 与 `next_offset`（number 或 null），有下一页时渲染提示 `More matches: call skill_search with the same queries and offset: N`。查询与名称做 NFKC 归一化，camelCase/snake_case/kebab-case 拆词，简单英文复数归并，中文用 `Intl.Segmenter('zh', { granularity: 'word' })` 分词（不可用时回退），过滤中英文停用词；技能域别名只扩展候选词，且仍须命中真实 name/description token。排序保持精确名/前缀/包含/词命中/一编辑容错/名称序的确定性规则，不返回正文。
- 结果摘要按词/标识符边界截断（英文优先退到空白/标点，中文优先按 Segmenter 词边界），仍遵守 `descriptionMaxLength` 20–500、默认 140；总渲染文本预算 2000 字符。预算裁剪后 `next_offset = offset + 实际返回 matches 数`；超界 offset 与预算清空的页面都有明确提示。
- 旧会话若历史里已有安装前的完整目录，需 `/compact` 或新开会话才切换为短提示；旧会话的 `skill_search` 缓存会自动回填。
- 已知上游限制：Deep PTC 3.0.1 在 DSH 0.4.0-alpha.1 上被其自身版本检查跳过；详见英文 README 的 Compatibility matrix。

## 反馈

欢迎在 https://github.com/blmugknj/dsh-lazy-skills/issues/new/choose 报告问题或提需求；请附 DSH 版本、插件版本、相关配置与日志，并遮挡 API key 和隐私内容。
