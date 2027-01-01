# Changelog

## [0.5.0] - 2027-01-01

### Added
- `residentSkills` config for keeping selected skill summaries visible in the condensed catalog.
- Unified **懒加载** settings page (standalone, or merged into the tools page as a **技能** tab when both plugins are installed).
- `lazy_skills_settings` agent tool for get/add/remove/set/reset through `configEditor`.
- `enabled: false` now skips registering `lazy_skills_settings` as well as `skill_search`.
- Local-only settings API and regression tests.

## [0.4.2] - 2026-12-31

- Fixed English plural normalization for `cases`, `responses`, `statuses`, `uses`, and `classes`; `cases` now matches `case-helper`.
- Synced the package version assertion and added plural/search regression coverage.

## [0.4.1] - 2026-12-29

- Reused a module-level `Intl.Segmenter` instance by default while preserving injected segmenter implementations for tests.

## [0.4.0] - 2026-12-26

- `skill_search` retrieval: NFKC normalization, camelCase/snake_case/kebab-case splitting, simple ASCII plural folding, `Intl.Segmenter('zh', { granularity: 'word' })` Chinese word segmentation with token fallback, Chinese/English stopword filtering, and a skill-domain Chinese capability alias table. Aliases only extend candidate terms and still require real name/description token hits; tier 0-4, one-edit fuzzy matching, multi-query, `namePrefix`, and deterministic name ordering remain.
- `clipDescription()` now clips at word/identifier boundaries (English backs off to whitespace/punctuation; Chinese prefers Segmenter word boundaries) within `descriptionMaxLength` (20-500, default 140), keeping later trigger phrases instead of first-sentence-only trimming.
- `skill_search` adds optional `offset` (integer, default 0, clamped to 0-10000); results include `offset` and `next_offset` (number or null). Pagination runs after ranking and `namePrefix` filtering; the renderer prints `More matches: call skill_search with the same queries and offset: N`; when the 2000-character output budget pops trailing matches, `next_offset` is `offset + returned matches length`; out-of-range offsets and budget-emptied pages get explicit messages. Existing `total`/`matched`/`matches` fields keep their meaning.
- Performance: the earlier synthetic 78-entry benchmark (10 realistic entries plus 68 padded entries, median 0.298 ms/call) was not representative. Re-measured on a real 77-entry catalog (median description length 164 chars, 56 entries with CJK): `searchCatalog` took 1.15-1.71 ms/call median (max p95 2.51 ms). Added a per-entry `WeakMap` index cache keyed by entry object and validated by `name`/`description` (catalog snapshot replacement or field change invalidates it); the same real-catalog benchmark after caching: overall median 0.0461 ms/call, max median 0.1337 ms, worst p95 0.2839 ms (16 scenarios x 1000 calls). Query preprocessing still runs once per `searchCatalog` call. Verified through the actual plugin harness path (`apply` → pre-step → `tool.execute`) on the same catalog: steady overall median 0.0506 ms/call, max p95 0.3099 ms (cold first calls max about 4.86 ms); cache snapshot and entry object identity are reused.
- Tests: 37 unit tests pass (29 existing + 7 search/clipping/pagination/schema tests + 1 entry-index cache reuse/invalidation test).

## [0.3.1] - 2026-12-24

- Added an installation/upgrade/uninstall section, feedback entry point and CI/npm badges to README; added concise Chinese README (`README.zh.md`, included in the npm package).
- Corrected the coexistence note: `dsh-lazy-tools-lite@0.2.2` already supports DSH 0.4 alpha; 0.2.1 users should upgrade it separately.
- Added GitHub bug report and feature request issue templates; verified installing `dsh-lazy-skills` from the npm registry into an isolated profile with the desktop DSH CLI.
- Runtime code is unchanged from 0.3.0; 29 unit tests pass.

## [0.3.0] - 2026-12-24

- Widened `engines.dsh` to `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0` so DSH 0.4.0-alpha.1 no longer refuses the plugin; DSH 0.3.0-rc.4 support retained.
- Verified DSH 0.4.0-alpha.1 standard mode with real model calls: `skill_search` → official `skill`, explicit `/skill` message, mid-session catalog update and resumed-session hydration. Catalog 142 characters for 7/8/9 skills, `source.entries` preserved.
- Documented upstream limitation: Deep PTC 3.0.1 rejects 0.4.0-alpha.1 in its own `supportsHost` check (RC-only), so Deep PTC 0.4-alpha testing waits for an upstream release; `dsh-lazy-tools-lite@0.2.1` also needs its own engine update.

## [0.2.2] - 2026-12-19

- Added on-demand cache hydration directly in `skill_search.execute` using the visible session catalog; pre-step hydration remains as a fast path.
- Search improvements: camelCase tokenization, Chinese/multi-word token matching, one-edit fuzzy fallback for Latin tokens, deterministic ranking preserved.
- Shortened the hidden-catalog hint to 143 characters for 78 skills (from 190); full 78-skill catalog measured at 18,654 characters.
- Exported a dependency-free standard `Config` schema with default filling and validation of unknown keys/invalid values.
- Verified on DSH 0.3.0-rc.4 and Deep PTC 2.9.9: standard/PTC new sessions compress to 143 characters with entries intact, mid-session catalog updates refresh, and a real `/compact` leaves the catalog short. Documented old-session historical catalog caveat.
- Expanded unit tests from 25 to 28.

## [0.2.1] - 2026-12-17

- Documentation and metadata correction release; runtime code is unchanged from 0.2.0.
- README now states the accurate GitHub/npm publication status, explains how `dsh-lazy-skills` and `dsh-lazy-tools-lite` work together, and records that the real profile already has `skill_search` in lazy-tools-lite `noDefer`.
- Added the complete coexistence configuration, old-session hydration behavior and compaction/schema limits to the published README. 0.2.0 remains an earlier release with outdated publication-status wording.

## [0.2.0] - 2026-12-17

- Added `skill_search` with deterministic ranking, per-agent cached search, prefix filter, limit clamping, description truncation, honest empty results and a 2000-character output budget.
- Added automatic degradation: when `searchTool` is false, the tools service is missing, or registration fails, catalog compression is disabled and the original catalog stays visible.
- Removed unsupported `minimum`/`maximum` schema keywords so Deep PTC exposes typed `skill_search` arguments; limit is clamped in `execute`.
- Verified standard and Deep PTC modes in an isolated virtual DSH, including `dsh-lazy-tools-lite` coexistence and `noDefer` configuration.
- Fixed old sessions after an app restart returning `cache: missing` from `skill_search`: pre-step hydrates per-agent entries from the newest visible `skill-catalog` session event; new injections override it; malformed sessions fail open (25 tests total).

## [0.1.0] - 2026-12-16

- Phase 1: standalone plugin scaffold and core `agent/pre-step` skill-catalog content rewrite.
- Added bounded per-agent catalog cache and fail-open error handling.
- Added unit tests for core transformation and cache boundaries.
