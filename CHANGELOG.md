# Changelog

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
