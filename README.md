# dsh-lazy-skills

Standalone DeepSeek Harness companion plugin that replaces the model-visible skill catalog with a short hint and registers a lightweight `skill_search` tool for on-demand discovery. Official `skill({ name })` still loads full instructions; `source.entries` stays intact for UI and other consumers.

## Status

Version 0.2.0. Implemented and verified in an isolated virtual DSH, then installed into the real profile on 2026-12-17 (local `link:` dependency, backup `package.json.bak-dsh-lazy-skills-20261217-010200`). **Restart DeepSeek Harness for the plugin to take effect in the running app.** Published on GitHub: https://github.com/blmugknj/dsh-lazy-skills (release v0.2.0). npm publication is pending a valid npm registry token (existing token is rejected with 401/404). **2026-12-17 hydration fix:** pre-step now restores per-agent entries from the newest visible `skill-catalog` in an existing session when the cache is empty after a restart; new catalog injections still override it. Restart the app once more to load this fix.

## Configuration

| Key | Default | Description |
|---|---:|---|
| `enabled` | `true` | `false` skips registration and leaves every pre-step message untouched. |
| `maxResults` | `8` | Default `skill_search` result count (clamped 1-20). |
| `descriptionMaxLength` | `140` | Per-result description truncation (20-500). |
| `searchTool` | `true` | Register `skill_search`. When `false`, catalog compression is also disabled so the model never sees a hint for a missing tool. |
| `debug` | `false` | Logs rewrite counts and error summaries only. |

## Behavior

- Only messages with `source.kind === 'skill-catalog'` are rewritten. `content` becomes one 190-character-ish text hint; message role/id/source/metadata stay unchanged.
- `source.entries` is copied into a bounded per-agent LRU cache (128 agents). `skill_search` reads that cache only; it never returns skill bodies.
- `skill_search` accepts `queries` (up to 5 keywords), `limit` (integer, default `maxResults`, max 20), and `namePrefix`. Ranking is deterministic: exact normalized name, name prefix, name substring, then description/keyword hit count, then name order. Names normalize case, hyphens, underscores, and spaces.
- Results omit the skill body and truncate descriptions; total rendered text is budgeted to at most 2000 characters. Empty cache, empty catalog, and no-match cases return explicit messages instead of inventing names.
- Reject decisions, missing catalogs, disabled mode, tool registration failure and rewrite errors fail open and return the original decision.
- User-invoked `/skill` messages (`skill-invocation`) and ordinary messages are never touched.

## Using `skill_search`

```js
await tools.skill_search({ queries: ['pdf', 'table'], limit: 5 })
await tools.skill_search({ namePrefix: 'office' })
```

Then call the official skill loader with an exact returned name: `skill({ name: 'exact-name' })`.

## Coexistence with dsh-lazy-tools-lite

With `dsh-lazy-tools-lite`'s default `Defer(*)`, `skill_search` is hidden from the model tool surface while `catalog` compression is still active. Add `skill_search` to the row's `noDefer` list. Because writing either `defer` or `noDefer` replaces lazy-tools-lite's shipped preset, restate `defer: ['Defer(*)']` and every resident tool you want visible:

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

Adding only `noDefer: ['skill_search']` does not keep masking: it replaces the preset and leaves `defer` empty. The config above was verified in an isolated virtual DSH: before it, `skill_search` was absent while `tool_search`/`defer_execute_tool` were present; after it, all three were present and `tool_search`/`defer_execute_tool` stayed available.

## Development

```sh
node --check index.js
node test/unit.test.mjs
```

## Limits

- **Old sessions after restart:** if the host does not re-inject the catalog, the pre-step listener now scans visible session events (`surface.nodes`) for the latest `skill-catalog` and hydrates the per-agent cache. Hidden older catalogs are ignored; malformed sessions fail open and remain `cache: missing`. Restart is required to pick up this code update.
- Deep PTC's SDK type renderer does not support `minimum`/`maximum` JSON-schema keywords; including them degrades the whole tool's argument type to `unknown`. `limit` is therefore clamped inside `execute`. Schema serialization is about 579 characters.
- Deep PTC compaction: three real `/compact` runs (including after catalog update/changes) kept the catalog at 190 characters; PTC re-issued an `update` catalog after compaction and the pre-step listener rewrote it again. The rebase branch in `context-modules.mjs:94-96` still re-renders from `entries` when a surviving catalog has `update`/`changes`, so this remains a guarded edge to watch on future DSH/Deep PTC upgrades.
- Credentialed virtual-DSH tests on 2026-12-17 passed standard mode (model called `skill_search` then `skill`, `/phase0-probe-skill`, follow-up turn) and Deep PTC mode (two `run_code` calls dispatching `skill_search` and `skill`).
- Real-profile installation requires an app restart to load the plugin; no restart was performed by the installer. Publishing npm/GitHub is still pending explicit approval.

## Design references

See `phase0-lazy-skills-发现与计划.md` in the workspace for Phase 0 findings.
