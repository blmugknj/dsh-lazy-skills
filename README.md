# dsh-lazy-skills

[![CI](https://github.com/blmugknj/dsh-lazy-skills/actions/workflows/ci.yml/badge.svg)](https://github.com/blmugknj/dsh-lazy-skills/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-lazy-skills)](https://www.npmjs.com/package/dsh-lazy-skills)

English | [中文说明](./README.zh.md)

Standalone DeepSeek Harness companion plugin that replaces the model-visible skill catalog with a short hint and registers a lightweight `skill_search` tool for on-demand discovery. Official `skill({ name })` still loads full instructions; `source.entries` stays intact for UI and other consumers.

## Status

**Version 0.5.0** — search and discovery upgrade: NFKC/identifier/plural normalization, Chinese `Intl.Segmenter` tokenization and skill-domain aliases, stopword filtering, word-boundary descriptions, `offset`/`next_offset` pagination with budget-aware hints, and a per-entry normalized index cache. Supports DSH 0.4.0-alpha.1 standard mode and retains DSH 0.3.0-rc.4 / Deep PTC 2.9.9 support. Source releases and changelog are published at https://github.com/blmugknj/dsh-lazy-skills. See CHANGELOG.md for 0.4.1 and 0.5.0 maintenance updates.

On the maintainer machine this package is installed into the real profile through the local `link:` dependency. With `dsh-lazy-tools-lite` 0.3.0+, `skill_search` is protected from hiding automatically; older 0.2.x needs the manual `noDefer` entry described below. Restart DeepSeek Harness after installing or upgrading the plugin.

## Compatibility matrix

| Host / companion | Status |
|---|---|
| DSH 0.3.0-rc.4 + Deep PTC 2.9.9 | Verified in standard and Deep PTC modes, including coexistence with `dsh-lazy-tools-lite`; catalog compressed to the short hint with `source.entries` intact. |
| DSH 0.4.0-alpha.1 (standard mode) | Verified with real model tool calls: `skill_search` → official `skill`, `/phase5-probe-skill` explicit invocation, mid-session catalog update, resumed old-session hydration, and unit tests 28/28. Catalog length was 142 characters for 7/8/9 skills with `source.entries` preserved. |
| DSH 0.4.0-alpha.1 + Deep PTC 3.0.1 | **Blocked upstream:** Deep PTC 3.0.1's `supportsHost` accepts only `-rc.N` DSH versions and rejects 0.4.0-alpha.1; the `deep-ptc` preset is unavailable there. Retest when Deep PTC publishes 0.4-alpha support. |
| Deep PTC 3.0.1 on DSH 0.3.0-rc.4 | Deep PTC 3.0.1 is the latest npm release (`engines.dsh >=0.3.0-rc.1`); our pre-step/catalog code is unchanged and expected to work, but the 0.4-alpha test run used standard mode because of the upstream limit above. |

Engine range: `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`. `dsh-lazy-tools-lite@0.2.2` now supports DSH 0.4 alpha as well (`^0.3.0-rc.2 || ^0.4.0-alpha.1`); if you still have 0.2.1, upgrade it separately before using both on 0.4 alpha. This plugin works without it.

## Install

- **Desktop app:** open **Settings → Plugins → Add plugin**, choose the npm package or a local checkout/tarball, then restart DSH.
- **CLI (verified on an isolated profile):** `dsh plugin --profile <profile> add dsh-lazy-skills` (for example `--profile desktop`). Add a version such as `dsh-lazy-skills@0.4.0` to pin one. The bundle patch inserts the `lazy-skills` row and adds the bundle to the profile.
- **Upgrade:** run the same add command with `dsh-lazy-skills@latest`, or update through Settings → Plugins, then restart. Back up `~/.dsh/profiles/<profile>/package.json` before any manual profile edit.
- **Uninstall:** disable/remove it in Settings → Plugins, or remove `dsh-lazy-skills` from the profile's `dependencies` and `dsh.profile.bundles`, then restart. No other files need cleanup.
- **If using `dsh-lazy-tools-lite` 0.3.0+:** no manual configuration is needed; `skill_search` is protected automatically. With 0.2.x, add `skill_search` to its `noDefer` list before restarting. Restart is required after install or upgrade.
- **Quick check:** after restart, call `skill_search({ queries: ["office"] })` and then `skill({ name: "office" })`.

## Feedback

Bug reports and missing cases are welcome at https://github.com/blmugknj/dsh-lazy-skills/issues/new/choose (templates ask for DSH version, plugin version, relevant config and logs). Please redact API keys and private session content. There are no external users' reports yet; feedback will drive the next priority.

## Configuration

The plugin exports a dependency-free standard `Config` schema (`~standard.validate`) that fills defaults and rejects unknown keys or invalid values.

| Key | Default | Description |
|---|---:|---|
| `enabled` | `true` | `false` skips registration and leaves every pre-step message untouched. |
| `maxResults` | `8` | Default `skill_search` result count (1-20). |
| `descriptionMaxLength` | `140` | Per-result description truncation (20-500). |
| `searchTool` | `true` | Register `skill_search`. When `false`, catalog compression is also disabled so the model never sees a hint for a missing tool. |
| `residentSkills` | `[]` | Skill names kept visible in the condensed catalog. Full skill bodies still load on demand via `skill({name})`. |
| `debug` | `false` | Logs rewrite counts and error summaries only. |

## Settings page and AI tool

When `dsh-lazy-tools-lite` is installed, open **Settings → 懒加载** and use the **技能** tab; the page lists skills and lets you check which ones stay visible in the condensed catalog. When installed alone, this plugin registers the same **懒加载** settings entry itself. When both plugins are installed, the tools plugin owns one page with both tabs and this client does not register a duplicate section.

The host also registers the `lazy_skills_settings` agent tool: `action: get` lists current residents and available skills; `add` / `remove` / `set` / `reset` update `residentSkills` in the current profile through `configEditor`, so upgrades do not overwrite the choice and no source patch is needed.

## Behavior

- Only messages with `source.kind === 'skill-catalog'` are rewritten. `content` becomes one short hint (**143 characters** for 78 skills; no `<available_skills>` block); message role/id/source/metadata stay unchanged.
- `source.entries` is copied into a bounded per-agent LRU cache (128 agents). `skill_search` reads that cache only; it never returns skill bodies.
- If the cache is missing, both `agent/pre-step` and `skill_search.execute` can hydrate from the newest visible `skill-catalog` session event (`exec.agent.session`); a new catalog injection still overrides the hydrated snapshot, and malformed sessions fail open.
- `skill_search` accepts `queries` (up to 5 keywords), `limit` (integer, default `maxResults`, max 20), `namePrefix`, and `offset` (integer, default 0, clamped to 0-10000). Ranking is deterministic: exact normalized name, name prefix, name substring, name/description token hit count, then one-edit fuzzy fallback for Latin tokens, then name order. Names and queries are NFKC-normalized; camelCase, snake_case and kebab-case split into words; simple ASCII plurals fold; Chinese queries use `Intl.Segmenter('zh', { granularity: 'word' })` with a token fallback when unavailable; Chinese/English stopwords are ignored for keyword hits; skill-domain aliases only add candidate terms that still have to hit a real name/description token.
- Results omit the skill body; descriptions are clipped at word/identifier boundaries (English backs off to whitespace/punctuation, Chinese prefers `Intl.Segmenter` word boundaries) within `descriptionMaxLength` (20-500, default 140). Total rendered text is budgeted to at most 2000 characters. Pages return `offset` and `next_offset` (number or null); when budget trimming drops trailing matches, `next_offset` points at the first omitted match (`offset + returned matches`), and the renderer adds a `More matches: call skill_search with the same queries and offset: N` hint. Out-of-range offsets and budget-emptied pages return explicit messages; empty cache, empty catalog, and no-match cases never invent names.
- Reject decisions, missing catalogs, disabled mode, tool registration failure and rewrite errors fail open and return the original decision.
- User-invoked `/skill` messages (`skill-invocation`) and ordinary messages are never touched.

## Using `skill_search`

```js
await tools.skill_search({ queries: ['pdf', 'table'], limit: 5 })
await tools.skill_search({ queries: ['pdf', 'table'], limit: 5, offset: 5 })
await tools.skill_search({ queries: ['PDFTools'], limit: 5 })
await tools.skill_search({ namePrefix: 'office' })
```

Then call the official skill loader with an exact returned name: `skill({ name: 'exact-name' })`.

## Relationship with `dsh-lazy-tools-lite`

The two plugins are complementary but independent (no code or package dependency between them):

- `dsh-lazy-tools-lite` masks long-tail **tool schemas** and provides `tool_search` / `defer_execute_tool` to reveal them on demand.
- `dsh-lazy-skills` compresses the **skill catalog** and provides `skill_search` to discover skills on demand; the official `skill` tool still loads full instructions.
- With `dsh-lazy-tools-lite` 0.3.0+, `skill_search` is protected from hiding automatically, so installing both plugins works without manual configuration. Older 0.2.x releases treat `skill_search` as an ordinary tool; for those add `skill_search` to `noDefer` (see the legacy config below).
- If either plugin is removed, the other still works.
- Verified in an isolated virtual DSH: with default lazy-tools-lite, `skill_search` was absent while `tool_search`/`defer_execute_tool` were present; after the config below, all were present and two consecutive turns showed one catalog and no errors. Deep PTC coexistence was also verified (`run_code`, `deep_ptc_tools`, typed `skill_search`).

### Legacy 0.2.x manual config

For older `dsh-lazy-tools-lite` releases (before 0.3.0), put `skill_search` in `noDefer`. Because writing either `defer` or `noDefer` replaces lazy-tools-lite's shipped preset, restate `defer: ['Defer(*)']` and every resident tool you want visible:

```yaml
- id: lazy-tools-lite
  config:
    defer: ['Defer(*)']
    noDefer:
      - read
      - read_image
      - write
      - edit
      - glob
      - grep
      - bash
      - pwsh
      - apply_patch
      - skill
      - todo_write
      - ask_user
      - ask_user_question
      - ui_card
      - task_brief
      - project_cards
      - web_search
      - web_fetch
      - present
      - skill_search
```

Adding only `noDefer: ['skill_search']` does not keep masking: it replaces the preset and leaves `defer` empty.

## Development

```sh
node --check index.js
node test/unit.test.mjs
```

## Limits and verification notes

- **Old sessions:** a session whose history already contains a full catalog from before this plugin (or from before installation) keeps that historical full message until the host compacts it or a new session starts. New standard and Deep PTC sessions in DSH 0.3.0-rc.4 / Deep PTC 2.9.9 both produced the 143-character hint with `source.entries` intact.
- **Deep PTC compaction:** a real `/compact` on DSH 0.3.0-rc.4 / Deep PTC 2.9.9 compressed 15 history items (~20,129 tokens) and the subsequent catalog stayed at 143 characters with 29 entries. The rebase branch in `context-modules.mjs:94-96` still remains a regression to watch on future upgrades.
- **True catalog size measured on this machine:** the full 78-skill `<available_skills>` catalog is 18,654 characters; the new prompt is 143 characters (the previous short prompt was 190 characters, so this release saves another 47 characters per request). Approximate reduction from the full catalog is 18,511 characters (~5.3k tokens at 3.5 chars/token).
- **Deep PTC schema typing:** `minimum`/`maximum` JSON-schema keywords degrade the whole tool's argument type to `unknown`; `limit` is clamped inside `execute`. Schema serialization remains about 579 characters.
- **Credentialed virtual-DSH tests:** standard mode and Deep PTC both passed with real model calls; `/phase0-probe-skill`, old-session hydration and mid-session catalog updates were verified. The 28-test unit suite covers rewriting, metadata preservation, cache isolation/LRU, on-demand hydration, search ranking/tokens/fuzzy fallback, truncation, empty results, output budget, schema size, config validation and fail-open paths.
- Release history: 0.2.0 was the first npm/GitHub release; 0.2.1 corrected its documentation; 0.2.2 added code optimizations; 0.3.0 widened `engines.dsh` for DSH 0.4.0-alpha.1 standard mode; 0.3.1 adds installation/feedback docs, Chinese README and issue templates (runtime unchanged); 0.4.0 adds normalized retrieval (Chinese segmentation/aliases/stopwords), word-boundary summaries, offset/next_offset pagination and the per-entry index cache.
