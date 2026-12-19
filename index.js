// dsh-lazy-skills: catalog compression plus on-demand skill discovery.
// The pre-step listener only replaces the model-visible text of host-published
// skill-catalog messages; source.entries, message identity and every other
// message remain untouched. skill_search reads the per-agent cached entries.

export const inject = ['tools'];

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  maxResults: 8,
  descriptionMaxLength: 140,
  searchTool: true,
  debug: false,
});

const MAX_CACHED_AGENTS = 128;
const MAX_RESULTS_LIMIT = 20;
const MAX_QUERY_COUNT = 5;
const MAX_OUTPUT_CHARS = 2000;
const MIN_DESCRIPTION_MAX_LENGTH = 20;
const MAX_DESCRIPTION_MAX_LENGTH = 500;

function clampInteger(value, fallback, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function resolveConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {};
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_CONFIG.enabled,
    maxResults: Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), MAX_RESULTS_LIMIT) : DEFAULT_CONFIG.maxResults,
    descriptionMaxLength: clampInteger(input.descriptionMaxLength, DEFAULT_CONFIG.descriptionMaxLength, MIN_DESCRIPTION_MAX_LENGTH, MAX_DESCRIPTION_MAX_LENGTH),
    searchTool: typeof input.searchTool === 'boolean' ? input.searchTool : DEFAULT_CONFIG.searchTool,
    debug: input.debug === true,
  };
}

const CONFIG_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean', meta: { default: true, description: 'Disable all catalog rewriting and tool registration when false.' } },
    maxResults: { type: 'integer', meta: { default: 8, description: 'Default skill_search result count (1-20).' } },
    descriptionMaxLength: { type: 'integer', meta: { default: 140, description: 'Per-result description truncation (20-500).' } },
    searchTool: { type: 'boolean', meta: { default: true, description: 'Register skill_search; false also disables catalog compression.' } },
    debug: { type: 'boolean', meta: { default: false, description: 'Log rewrite counts and error summaries only.' } },
  },
  additionalProperties: false,
};

export const Config = {
  ...CONFIG_SCHEMA,
  type: 'object',
  dict: CONFIG_SCHEMA.properties,
  meta: { default: {} },
  toJSON() { return CONFIG_SCHEMA; },
  '~standard': {
    version: 1,
    vendor: 'dsh-lazy-skills',
    validate(value) {
      const input = value === undefined || value === null ? {} : value;
      if (typeof input !== 'object' || Array.isArray(input)) return { issues: [{ message: 'config must be an object', path: [] }] };
      const issues = [];
      const known = new Set(Object.keys(DEFAULT_CONFIG));
      for (const key of Object.keys(input)) if (!known.has(key)) issues.push({ message: `unknown config key "${key}"`, path: [key] });
      for (const key of ['enabled', 'searchTool', 'debug']) if (input[key] !== undefined && typeof input[key] !== 'boolean') issues.push({ message: `${key} must be a boolean`, path: [key] });
      if (input.maxResults !== undefined && (!Number.isInteger(input.maxResults) || input.maxResults < 1 || input.maxResults > MAX_RESULTS_LIMIT)) issues.push({ message: `maxResults must be an integer between 1 and ${MAX_RESULTS_LIMIT}`, path: ['maxResults'] });
      if (input.descriptionMaxLength !== undefined && (!Number.isInteger(input.descriptionMaxLength) || input.descriptionMaxLength < MIN_DESCRIPTION_MAX_LENGTH || input.descriptionMaxLength > MAX_DESCRIPTION_MAX_LENGTH)) issues.push({ message: `descriptionMaxLength must be an integer between ${MIN_DESCRIPTION_MAX_LENGTH} and ${MAX_DESCRIPTION_MAX_LENGTH}`, path: ['descriptionMaxLength'] });
      if (issues.length > 0) return { issues };
      return { value: resolveConfig(input) };
    },
  },
};

export function catalogPrompt(count) {
  const label = `${count} skill${count === 1 ? '' : 's'}`;
  return `Skill catalog hidden (${label}). Use skill_search({queries:["kw"]}) to find a skill, then skill({name:"exact-name"}). User /skill still works.`;
}

export function agentCacheKey(agent) {
  if (agent === null || typeof agent !== 'object') return undefined;
  const id = agent.session?.id ?? agent.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

export function readCatalogEntries(source) {
  if (source === null || typeof source !== 'object' || source.kind !== 'skill-catalog' || !Array.isArray(source.entries)) return undefined;
  const entries = [];
  for (const entry of source.entries) {
    if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string' || entry.name === '' || typeof entry.description !== 'string') return undefined;
    entries.push({ name: entry.name, description: entry.description });
  }
  return entries;
}

export function createCatalogCache(maxAgents = MAX_CACHED_AGENTS) {
  const limit = Number.isInteger(maxAgents) && maxAgents > 0 ? maxAgents : MAX_CACHED_AGENTS;
  const snapshots = new Map();
  return {
    set(key, entries) {
      if (typeof key !== 'string' || key === '' || !Array.isArray(entries)) return;
      const snapshot = Object.freeze(entries.map(entry => Object.freeze({ name: entry.name, description: entry.description })));
      snapshots.delete(key);
      snapshots.set(key, snapshot);
      while (snapshots.size > limit) snapshots.delete(snapshots.keys().next().value);
    },
    get(key) {
      const snapshot = snapshots.get(key);
      if (snapshot === undefined) return undefined;
      snapshots.delete(key);
      snapshots.set(key, snapshot);
      return snapshot;
    },
    has(key) { return snapshots.has(key); },
    delete(key) { return snapshots.delete(key); },
    clear() { snapshots.clear(); },
    keys() { return [...snapshots.keys()]; },
    get size() { return snapshots.size; },
  };
}

function report(logger, level, message) {
  const fn = logger?.[level];
  if (typeof fn === 'function') fn.call(logger, message);
}

function errorSummary(error) {
  return error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : String(error);
}

export function transformDecision(decision, { agentKey, cache, config = DEFAULT_CONFIG, logger } = {}) {
  if (decision === null || typeof decision !== 'object' || decision.kind === 'reject' || config.enabled === false || !Array.isArray(decision.messages)) return decision;
  let rewritten = 0;
  let totalEntries = 0;
  const messages = decision.messages.map(message => {
    if (message === null || typeof message !== 'object') return message;
    const entries = readCatalogEntries(message.source);
    if (entries === undefined) return message;
    if (cache !== undefined && agentKey !== undefined) cache.set(agentKey, entries);
    rewritten += 1;
    totalEntries += entries.length;
    return { ...message, content: [{ type: 'text', text: catalogPrompt(entries.length) }] };
  });
  if (rewritten === 0) return decision;
  if (config.debug === true) report(logger, 'info', `[lazy-skills] rewrote ${rewritten} catalog message(s), ${totalEntries} entries`);
  return { ...decision, messages };
}

export function normalizeName(value) {
  return String(value).toLowerCase().replace(/[-_\s]+/g, '');
}

function splitCamel(value) {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

function tokens(value) {
  return splitCamel(value).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function editDistanceAtMostOne(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let differences = 0;
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i] && ++differences > 1) return false;
    return differences <= 1;
  }
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < longer.length && j < shorter.length) {
    if (longer[i] === shorter[j]) { i += 1; j += 1; continue; }
    if (skipped) return false;
    skipped = true;
    i += 1;
  }
  return true;
}

export function clipDescription(value, maxLength) {
  const normalized = String(value).replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function scoreEntry(entry, queries) {
  const name = entry.name.toLowerCase();
  const normalized = normalizeName(entry.name);
  const description = entry.description.toLowerCase();
  const words = tokens(`${entry.name} ${entry.description}`);
  let best = { tier: Number.POSITIVE_INFINITY, hits: 0 };
  for (const query of queries) {
    const normalizedQuery = normalizeName(query);
    if (normalizedQuery === '') continue;
    let tier = Number.POSITIVE_INFINITY;
    let hits = 0;
    if (normalized === normalizedQuery) { tier = 0; hits = 1; }
    else if (normalized.startsWith(normalizedQuery)) { tier = 1; hits = 1; }
    else if (normalized.includes(normalizedQuery)) { tier = 2; hits = 1; }
    else {
      const terms = tokens(query);
      hits = terms.reduce((count, term) => count + (description.includes(term) || name.includes(term) ? 1 : 0), 0);
      if (hits > 0) {
        tier = 3;
      } else {
        const fuzzyHits = terms.reduce((count, term) => {
          if (!/^[a-z0-9]+$/i.test(term) || term.length < 4) return count;
          return count + (words.some(word => word.length >= 4 && editDistanceAtMostOne(term, word)) ? 1 : 0);
        }, 0);
        if (fuzzyHits > 0) { tier = 4; hits = fuzzyHits; }
      }
    }
    if (tier < best.tier || (tier === best.tier && hits > best.hits)) best = { tier, hits };
  }
  return best;
}

export function searchCatalog(sourceEntries, rawArgs, rawConfig) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : resolveConfig();
  if (!Array.isArray(sourceEntries)) return { total: 0, matched: 0, matches: [], cache: 'missing' };
  const entries = sourceEntries.filter(entry => entry !== null && typeof entry === 'object' && typeof entry.name === 'string' && entry.name !== '' && typeof entry.description === 'string');
  const args = rawArgs !== null && typeof rawArgs === 'object' ? rawArgs : {};
  const queries = Array.isArray(args.queries) ? args.queries.filter(query => typeof query === 'string' && query.trim() !== '').map(query => query.trim()).slice(0, MAX_QUERY_COUNT) : [];
  const prefix = typeof args.namePrefix === 'string' && args.namePrefix.trim() !== '' ? normalizeName(args.namePrefix.trim()) : '';
  const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), MAX_RESULTS_LIMIT) : config.maxResults;
  const base = prefix ? entries.filter(entry => normalizeName(entry.name).startsWith(prefix)) : entries;
  const ranked = [];
  for (const entry of base) {
    const score = queries.length === 0 ? { tier: 4, hits: 0 } : scoreEntry(entry, queries);
    if (queries.length > 0 && score.tier === Number.POSITIVE_INFINITY) continue;
    ranked.push({ entry, tier: score.tier, hits: score.hits });
  }
  ranked.sort((left, right) => left.tier - right.tier || right.hits - left.hits || (left.entry.name < right.entry.name ? -1 : left.entry.name > right.entry.name ? 1 : 0));
  const matched = ranked.length;
  const result = {
    total: entries.length,
    matched,
    matches: ranked.slice(0, limit).map(({ entry }) => ({ name: entry.name, description: clipDescription(entry.description, config.descriptionMaxLength) })),
  };
  while (result.matches.length > 0 && renderSearchResult(result).length > MAX_OUTPUT_CHARS) result.matches.pop();
  return result;
}

export function renderSearchResult(value) {
  if (value === null || typeof value !== 'object' || !Array.isArray(value.matches)) return 'No skill search result.';
  if (value.cache === 'missing') return 'No cached skill catalog for this session yet. Wait for the next catalog refresh, then call skill_search again.';
  if (value.total === 0) return 'The cached skill catalog is empty.';
  if (value.matches.length === 0) return `No matching skills in ${value.total} cached skills. Try broader keywords.`;
  const matchedNote = Number.isInteger(value.matched) && value.matched > value.matches.length ? ` (${value.matched} matched)` : '';
  const lines = [`matches: ${value.matches.length} of ${value.total}${matchedNote} (catalog hidden; call skill({ name }) to load full instructions)`];
  value.matches.forEach((match, index) => lines.push(`${index + 1}. ${match.name} — ${match.description}`));
  return lines.join('\n');
}

export function findVisibleCatalogEntries(session) {
  if (session === null || typeof session !== 'object') return undefined;
  const nodes = session.surface?.nodes;
  const end = session.seq;
  if (!Array.isArray(nodes) || !Number.isInteger(end) || end < 0 || typeof session.eventAt !== 'function') return undefined;
  const visible = new Set(nodes);
  for (let seq = end - 1; seq >= 0; seq -= 1) {
    let event;
    try { event = session.eventAt(seq); } catch { return undefined; }
    if (event === undefined || event === null) return undefined;
    if (event.type !== 'user/message' || event.data?.source?.kind !== 'skill-catalog') continue;
    const entries = readCatalogEntries(event.data.source);
    if (entries === undefined) continue;
    if (visible.has(event.seq ?? seq)) return entries;
  }
  return undefined;
}

export function hydrateCatalogCache(cache, agentKey, session) {
  if (cache === null || typeof cache !== 'object' || typeof cache.has !== 'function' || agentKey === undefined || cache.has(agentKey)) return false;
  const entries = findVisibleCatalogEntries(session);
  if (entries === undefined) return false;
  cache.set(agentKey, entries);
  return true;
}

export function createSearchTool({ cache, config } = {}) {
  const settings = config && typeof config === 'object' ? config : resolveConfig();
  return {
    name: 'skill_search',
    description: 'Search the hidden skill catalog by keyword. Returns short name/description matches only; load full instructions with skill({ name }).',
    parameters: {
      type: 'object',
      properties: {
        queries: { type: 'array', items: { type: 'string' }, description: '1-5 keywords; omit for name order.' },
        limit: { type: 'integer', description: `Max matches (default ${settings.maxResults}, max ${MAX_RESULTS_LIMIT}).` },
        namePrefix: { type: 'string', description: 'Only names starting with this prefix.' },
      },
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: renderSearchResult(value) }],
    },
    execute: async (args, exec) => {
      const key = agentCacheKey(exec?.agent);
      if (key === undefined) return searchCatalog(undefined, args, settings);
      let entries = cache?.get(key);
      if (entries === undefined) {
        try {
          hydrateCatalogCache(cache, key, exec?.agent?.session);
          entries = cache?.get(key);
        } catch {
          entries = undefined;
        }
      }
      return searchCatalog(entries, args, settings);
    },
  };
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const cache = createCatalogCache();
  let compress = config.enabled && config.searchTool;
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => cache.clear(), 'lazy-skills.cache');
  }
  if (config.enabled && !config.searchTool) {
    report(ctx.logger, 'warn', 'lazy-skills: searchTool is disabled; catalog compression is disabled too');
  }
  if (config.enabled && config.searchTool) {
    if (typeof ctx.tools?.register === 'function') {
      try {
        const register = () => ctx.tools.register(createSearchTool({ cache, config }));
        if (typeof ctx.effect === 'function') ctx.effect(register, 'lazy-skills.skill_search');
        else register();
      } catch (error) {
        compress = false;
        report(ctx.logger, 'warn', `[lazy-skills] skill_search registration failed; catalog left unchanged: ${errorSummary(error)}`);
      }
    } else {
      compress = false;
      report(ctx.logger, 'warn', 'lazy-skills: tools service is unavailable; catalog left unchanged');
    }
  }
  if (typeof ctx.on !== 'function') {
    report(ctx.logger, 'warn', 'lazy-skills: context has no event API; inactive');
    return;
  }
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    try {
      if (!compress || decision === null || typeof decision !== 'object' || decision.kind === 'reject' || !Array.isArray(decision.messages)) return decision;
      const agentKey = agentCacheKey(payload?.agent);
      if (agentKey !== undefined && !cache.has(agentKey)) {
        try {
          hydrateCatalogCache(cache, agentKey, payload?.agent?.session);
        } catch (error) {
          if (config.debug) report(ctx.logger, 'warn', `[lazy-skills] cache hydration failed; continuing with empty cache: ${errorSummary(error)}`);
        }
      }
      return transformDecision(decision, { agentKey, cache, config, logger: ctx.logger });
    } catch (error) {
      if (config.debug) report(ctx.logger, 'warn', `[lazy-skills] catalog rewrite failed; kept original: ${errorSummary(error)}`);
      return decision;
    }
  });
}

export const __testing = {
  DEFAULT_CONFIG,
  MAX_CACHED_AGENTS,
  MAX_RESULTS_LIMIT,
  MAX_QUERY_COUNT,
  MAX_OUTPUT_CHARS,
  MIN_DESCRIPTION_MAX_LENGTH,
  MAX_DESCRIPTION_MAX_LENGTH,
  resolveConfig,
  catalogPrompt,
  agentCacheKey,
  readCatalogEntries,
  createCatalogCache,
  transformDecision,
  normalizeName,
  clipDescription,
  searchCatalog,
  renderSearchResult,
  createSearchTool,
  findVisibleCatalogEntries,
  hydrateCatalogCache,
};
