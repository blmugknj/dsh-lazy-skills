# Changelog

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
