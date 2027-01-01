// dsh-lazy-skills: catalog compression plus on-demand skill discovery.
// The pre-step listener only replaces the model-visible text of host-published
// skill-catalog messages; source.entries, message identity and every other
// message remain untouched. skill_search reads the per-agent cached entries.

export const inject = ['tools'];
const SETTINGS_ROUTE = '/plugins/dsh-lazy-skills/settings';
const MAX_RESIDENT_SKILLS = 200;

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  maxResults: 8,
  descriptionMaxLength: 140,
  searchTool: true,
  residentSkills: [],
  debug: false,
});

const MAX_CACHED_AGENTS = 128;
const MAX_RESULTS_LIMIT = 20;
const MAX_OFFSET_LIMIT = 10000;
const MAX_QUERY_COUNT = 5;
const MAX_OUTPUT_CHARS = 2000;
const MIN_DESCRIPTION_MAX_LENGTH = 20;
const MAX_DESCRIPTION_MAX_LENGTH = 500;

function normalizeStringList(value, maxItems = MAX_RESIDENT_SKILLS) {
  if (!Array.isArray(value)) return [];
  const out = []; const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (!name || name.length > 120 || seen.has(name)) continue;
    seen.add(name); out.push(name);
    if (out.length >= maxItems) break;
  }
  return out;
}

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
    residentSkills: normalizeStringList(input.residentSkills),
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
    residentSkills: { type: 'array', items: { type: 'string' }, meta: { default: [], description: 'Skill names kept visible in the condensed catalog.' } },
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
      if (input.residentSkills !== undefined && (!Array.isArray(input.residentSkills) || input.residentSkills.some(name => typeof name !== 'string' || !name.trim() || name.length > 120))) issues.push({ message: 'residentSkills must be an array of non-empty strings (max 120 chars)', path: ['residentSkills'] });
      if (issues.length > 0) return { issues };
      return { value: resolveConfig(input) };
    },
  },
};

export function catalogPrompt(count, residentEntries = []) {
  const label = `${count} skill${count === 1 ? '' : 's'}`;
  const base = `Skill catalog hidden (${label}). Use skill_search({queries:["kw"]}) to find a skill, then skill({name:"exact-name"}). User /skill still works.`;
  if (!Array.isArray(residentEntries) || residentEntries.length === 0) return base;
  return base + '\nResident skills (kept visible):\n' + residentEntries.map(entry => `- ${entry.name}: ${entry.description || ''}`).join('\n');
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
    const residentNames = new Set(Array.isArray(config.residentSkills) ? config.residentSkills : []);
    const residentEntries = entries.filter(entry => residentNames.has(entry.name)).map(entry => ({ name: entry.name, description: clipDescription(entry.description, config.descriptionMaxLength) }));
    return { ...message, content: [{ type: 'text', text: catalogPrompt(entries.length, residentEntries) }] };
  });
  if (rewritten === 0) return decision;
  if (config.debug === true) report(logger, 'info', `[lazy-skills] rewrote ${rewritten} catalog message(s), ${totalEntries} entries`);
  return { ...decision, messages };
}

export function normalizeName(value) {
  return String(value).normalize('NFKC').toLowerCase().replace(/[-_\s]+/g, '');
}

function splitCamel(value) {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

function splitIdentifier(value) {
  const prepared = String(value).normalize('NFKC').replace(/([A-Z]{2,})s\b/g, '$1');
  return splitCamel(prepared).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function singularizeToken(token) {
  if (!/^[a-z0-9]+$/.test(token) || token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (/(?:ss|^status|x|z|ch|sh)es$/.test(token) && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !/(?:ss|us|is)$/.test(token)) return token.slice(0, -1);
  return token;
}

export function toSearchTokens(value) {
  const seen = new Set();
  const result = [];
  for (const part of splitIdentifier(value)) {
    if (part === '') continue;
    const token = singularizeToken(part);
    if (token !== '' && !seen.has(token)) { seen.add(token); result.push(token); }
  }
  return result;
}

function tokens(value) {
  return toSearchTokens(value);
}

const STOPWORDS = new Set([
  '请问', '帮我', '请帮', '能否', '可以', '能不能', '我要', '想要', '我想', '需要', '怎么', '怎样', '如何', '有没有', '有什么', '哪些',
  '一个', '一下', '一些', '这个', '那个', '技能', '工具', '插件', '功能', '支持', '使用', '用于',
  '请', '帮', '我', '你', '找', '的', '了', '吗', '吧',
  'please', 'help', 'me', 'i', 'want', 'need', 'use', 'using', 'skill', 'skills', 'tool', 'tools', 'which', 'what', 'how',
  'find', 'this', 'that', 'a', 'an', 'the', 'for', 'to', 'of', 'is', 'are', 'can', 'could', 'would', 'you', 'my', 'with', 'and', 'or', 'in', 'on', 'it',
]);

const ALIASES = Object.freeze({
  '视频': ['video', 'bilibili', 'transcript', 'summary', 'caption'],
  '视频总结': ['video', 'bilibili', 'transcript', 'summary', 'caption'],
  'b站': ['bilibili', 'video'],
  'b站视频': ['video', 'bilibili', 'transcript', 'summary', 'caption'],
  '论文': ['paper', 'academic', 'literature', 'manuscript'],
  '论文润色': ['paper', 'academic', 'literature', 'polish', 'manuscript'],
  '学术': ['academic', 'paper', 'literature', 'manuscript'],
  '文献': ['paper', 'academic', 'literature', 'manuscript'],
  '润色': ['polish', 'paper', 'academic', 'manuscript'],
  '表格': ['spreadsheet', 'excel', 'xlsx', 'sheet', 'workbook'],
  '电子表格': ['spreadsheet', 'excel', 'xlsx', 'sheet', 'workbook'],
  '幻灯片': ['presentation', 'slide', 'ppt', 'powerpoint'],
  '演示文稿': ['presentation', 'slide', 'ppt', 'powerpoint'],
  '图片': ['image', 'diagram', 'chart', 'drawing', 'canvas'],
  '图表': ['image', 'diagram', 'chart', 'drawing', 'canvas'],
  '绘图': ['image', 'diagram', 'chart', 'drawing', 'canvas'],
  '画图': ['image', 'diagram', 'chart', 'drawing', 'canvas'],
  '文档': ['document', 'pdf', 'docx', 'word', 'office'],
  '网页': ['web', 'browser', 'page', 'url'],
  '浏览器': ['web', 'browser', 'page', 'url'],
  '翻译': ['translation', 'translate'],
  '课程': ['study', 'course', 'exam', 'homework', 'quiz'],
  '复习': ['study', 'course', 'exam', 'homework', 'quiz'],
  '考试': ['study', 'course', 'exam', 'homework', 'quiz'],
  '记忆': ['memory', 'recall', 'remember'],
  '回忆': ['memory', 'recall', 'remember'],
});

const CJK_RE = /[\p{Script=Han}]/u;
const ASCII_WORD_RE = /^[a-z0-9]+$/;

const DefaultSegmenter = globalThis.Intl?.Segmenter;
let defaultSegmenter;
function segmenterFor(SegmenterImpl) {
  if (typeof SegmenterImpl !== 'function') return null;
  if (SegmenterImpl !== DefaultSegmenter) return new SegmenterImpl('zh', { granularity: 'word' });
  if (defaultSegmenter === undefined) defaultSegmenter = new SegmenterImpl('zh', { granularity: 'word' });
  return defaultSegmenter;
}

export function segmentWords(text, SegmenterImpl = globalThis.Intl?.Segmenter) {
  const normalized = String(text).normalize('NFKC').toLowerCase();
  if (typeof SegmenterImpl !== 'function') return toSearchTokens(normalized);
  try {
    const segmenter = segmenterFor(SegmenterImpl);
    const words = [];
    for (const part of segmenter.segment(normalized)) {
      if (part.isWordLike === false || part.segment.trim() === '') continue;
      const token = singularizeToken(part.segment.toLowerCase());
      if (token !== '') words.push(token);
    }
    return words;
  } catch {
    return toSearchTokens(normalized);
  }
}

export function expandQueryTerms(query) {
  const normalizedQuery = normalizeName(query);
  const rawTerms = [];
  const aliasTerms = [];
  const rawSeen = new Set();
  const aliasSeen = new Set();
  const addRaw = (term) => {
    if (term === '' || STOPWORDS.has(term) || rawSeen.has(term)) return;
    rawSeen.add(term);
    rawTerms.push(term);
  };
  const addAliases = (key) => {
    const mapped = ALIASES[key];
    if (mapped === undefined) return;
    for (const value of mapped) {
      const term = singularizeToken(value);
      if (term === '' || rawSeen.has(term) || aliasSeen.has(term)) continue;
      aliasSeen.add(term);
      aliasTerms.push(term);
    }
  };
  const chunks = splitIdentifier(query);
  for (const chunk of chunks) {
    if (!CJK_RE.test(chunk)) {
      const term = singularizeToken(chunk);
      if (!STOPWORDS.has(chunk) && !STOPWORDS.has(term)) addRaw(term);
      addAliases(chunk);
      addAliases(term);
      continue;
    }
    addAliases(chunk);
    for (const word of segmentWords(chunk)) {
      const term = singularizeToken(word);
      if (STOPWORDS.has(word) || STOPWORDS.has(term)) continue;
      addRaw(term);
      addAliases(word);
      addAliases(term);
    }
  }
  return { normalizedQuery, rawTerms, aliasTerms };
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

const DESCRIPTION_WORD_RE = /[A-Za-z0-9_-]/;
const DESCRIPTION_BOUNDARY = /[\s,.;:!?，。；：！？、\/()（）[\]【】]/;

function lastBoundary(text, budget) {
  for (let index = budget; index > 0; index -= 1) {
    if (DESCRIPTION_BOUNDARY.test(text[index - 1])) return index;
  }
  return -1;
}

function lastSegmentBoundary(text, budget, SegmenterImpl) {
  if (typeof SegmenterImpl !== 'function') return -1;
  try {
    const segmenter = segmenterFor(SegmenterImpl);
    if (segmenter === null) return -1;
    let boundary = -1;
    for (const part of segmenter.segment(text)) {
      const end = part.index + part.segment.length;
      if (end > budget) break;
      boundary = end;
    }
    return boundary;
  } catch {
    return -1;
  }
}

export function clipDescription(value, maxLength, SegmenterImpl = globalThis.Intl?.Segmenter) {
  const normalized = String(value).replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  if (maxLength <= 3) return normalized.slice(0, Math.max(0, maxLength));
  const budget = maxLength - 3;
  const prev = normalized[budget - 1];
  const next = normalized[budget];
  let cut = budget;
  if (!DESCRIPTION_BOUNDARY.test(prev ?? '') && !DESCRIPTION_BOUNDARY.test(next ?? '')) {
    if (DESCRIPTION_WORD_RE.test(prev ?? '') && DESCRIPTION_WORD_RE.test(next ?? '')) {
      const boundary = lastBoundary(normalized, budget);
      if (boundary > 0) cut = boundary;
    } else if (CJK_RE.test(prev ?? '') || CJK_RE.test(next ?? '')) {
      let boundary = lastSegmentBoundary(normalized, budget, SegmenterImpl);
      if (boundary <= 0) boundary = lastBoundary(normalized, budget);
      if (boundary > 0) cut = boundary;
    }
  }
  return `${normalized.slice(0, cut).trimEnd()}...`;
}

const ENTRY_INDEX_CACHE = new WeakMap();

function createEntryIndex(entry) {
  const nameLower = String(entry.name).normalize('NFKC').toLowerCase();
  const descriptionLower = String(entry.description).normalize('NFKC').toLowerCase();
  return {
    searchText: `${nameLower} ${descriptionLower}`,
    normalizedName: normalizeName(entry.name),
    tokenSet: new Set(tokens(`${entry.name} ${entry.description}`)),
  };
}

export function buildEntryIndex(entry) {
  if (entry === null || typeof entry !== 'object') return createEntryIndex(entry);
  const cached = ENTRY_INDEX_CACHE.get(entry);
  if (cached !== undefined && cached.name === entry.name && cached.description === entry.description) return cached.index;
  const index = createEntryIndex(entry);
  ENTRY_INDEX_CACHE.set(entry, { name: entry.name, description: entry.description, index });
  return index;
}

function scoreEntry(index, expandedQueries) {
  let best = { tier: Number.POSITIVE_INFINITY, hits: 0 };
  for (const query of expandedQueries) {
    const normalizedQuery = query.normalizedQuery;
    if (normalizedQuery === '') continue;
    let tier = Number.POSITIVE_INFINITY;
    let hits = 0;
    if (index.normalizedName === normalizedQuery) { tier = 0; hits = 1; }
    else if (index.normalizedName.startsWith(normalizedQuery)) { tier = 1; hits = 1; }
    else if (index.normalizedName.includes(normalizedQuery)) { tier = 2; hits = 1; }
    else {
      const terms = [...new Set([...query.rawTerms, ...query.aliasTerms])];
      let termHits = 0;
      for (const term of terms) {
        const hit = CJK_RE.test(term) ? index.searchText.includes(term) : index.tokenSet.has(term);
        if (hit) termHits += 1;
      }
      if (termHits > 0) {
        tier = 3;
        hits = termHits;
      } else {
        let fuzzyHits = 0;
        for (const term of new Set(query.rawTerms)) {
          if (!ASCII_WORD_RE.test(term) || term.length < 4) continue;
          for (const word of index.tokenSet) {
            if (word.length >= 4 && ASCII_WORD_RE.test(word) && editDistanceAtMostOne(term, word)) { fuzzyHits += 1; break; }
          }
        }
        if (fuzzyHits > 0) { tier = 4; hits = fuzzyHits; }
      }
    }
    if (tier < best.tier || (tier === best.tier && hits > best.hits)) best = { tier, hits };
  }
  return best;
}

export function searchCatalog(sourceEntries, rawArgs, rawConfig) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : resolveConfig();
  if (!Array.isArray(sourceEntries)) return { total: 0, matched: 0, offset: 0, matches: [], next_offset: null, cache: 'missing' };
  const entries = sourceEntries.filter(entry => entry !== null && typeof entry === 'object' && typeof entry.name === 'string' && entry.name !== '' && typeof entry.description === 'string');
  const args = rawArgs !== null && typeof rawArgs === 'object' ? rawArgs : {};
  const queries = Array.isArray(args.queries) ? args.queries.filter(query => typeof query === 'string' && query.trim() !== '').map(query => query.trim()).slice(0, MAX_QUERY_COUNT) : [];
  const prefix = typeof args.namePrefix === 'string' && args.namePrefix.trim() !== '' ? normalizeName(args.namePrefix.trim()) : '';
  const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), MAX_RESULTS_LIMIT) : config.maxResults;
  const offset = Number.isInteger(args.offset) ? Math.min(Math.max(args.offset, 0), MAX_OFFSET_LIMIT) : 0;
  const base = prefix ? entries.filter(entry => normalizeName(entry.name).startsWith(prefix)) : entries;
  const expandedQueries = queries.map(expandQueryTerms);
  const ranked = [];
  for (const entry of base) {
    const score = queries.length === 0 ? { tier: 4, hits: 0 } : scoreEntry(buildEntryIndex(entry), expandedQueries);
    if (queries.length > 0 && score.tier === Number.POSITIVE_INFINITY) continue;
    ranked.push({ entry, tier: score.tier, hits: score.hits });
  }
  ranked.sort((left, right) => left.tier - right.tier || right.hits - left.hits || (left.entry.name < right.entry.name ? -1 : left.entry.name > right.entry.name ? 1 : 0));
  const matched = ranked.length;
  const result = {
    total: entries.length,
    matched,
    offset,
    matches: ranked.slice(offset, offset + limit).map(({ entry }) => ({ name: entry.name, description: clipDescription(entry.description, config.descriptionMaxLength) })),
    next_offset: null,
  };
  while (result.matches.length > 0) {
    result.next_offset = offset + result.matches.length < matched ? offset + result.matches.length : null;
    if (renderSearchResult(result).length <= MAX_OUTPUT_CHARS) break;
    result.matches.pop();
  }
  if (result.matches.length === 0) result.next_offset = null;
  return result;
}

export function renderSearchResult(value) {
  if (value === null || typeof value !== 'object' || !Array.isArray(value.matches)) return 'No skill search result.';
  if (value.cache === 'missing') return 'No cached skill catalog for this session yet. Wait for the next catalog refresh, then call skill_search again.';
  if (value.total === 0) return 'The cached skill catalog is empty.';
  const offset = Number.isInteger(value.offset) && value.offset > 0 ? value.offset : 0;
  const matched = Number.isInteger(value.matched) ? value.matched : value.matches.length;
  if (value.matches.length === 0) {
    if (matched > offset) return `No matches fit in the ${MAX_OUTPUT_CHARS}-character output budget at offset ${offset}. Try a smaller limit or a longer namePrefix.`;
    if (offset > 0 && offset >= matched) return `No more matches at offset ${offset} (${matched} matched).`;
    return `No matching skills in ${value.total} cached skills. Try broader keywords.`;
  }
  const matchedNote = Number.isInteger(value.matched) && value.matched > value.matches.length ? ` (${value.matched} matched)` : '';
  const lines = [`matches: ${value.matches.length} of ${value.total}${matchedNote} (catalog hidden; call skill({ name }) to load full instructions)`];
  value.matches.forEach((match, index) => lines.push(`${index + 1}. ${match.name} — ${match.description}`));
  if (Number.isInteger(value.next_offset) && value.next_offset >= 0) lines.push(`More matches: call skill_search with the same queries and offset: ${value.next_offset}`);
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
        offset: { type: 'integer', description: 'Start offset (default 0, max 10000).' },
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

function isLoopbackAddress(addr) { return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'; }
function isAllowedHostname(hostname) { return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'; }
function sendJson(res, status, body) { const payload = JSON.stringify(body); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload), 'Cache-Control': 'no-store' }); res.end(payload); }
function requireLoopback(req, res) {
  if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) { sendJson(res, 403, { ok: false, error: 'forbidden' }); return false; }
  let hostName = ''; try { hostName = new URL('http://' + ((req.headers && req.headers.host) || '')).hostname; } catch {}
  if (!isAllowedHostname(hostName)) { sendJson(res, 403, { ok: false, error: 'host-not-trusted' }); return false; }
  if (req.headers && req.headers.origin) { let originName = ''; try { originName = new URL(req.headers.origin).hostname; } catch {} if (!isAllowedHostname(originName)) { sendJson(res, 403, { ok: false, error: 'origin-not-trusted' }); return false; } }
  return true;
}
function readJsonBody(req, limit = 32768) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let settled = false;
    const fail = (err) => { if (!settled) { settled = true; reject(err); } };
    req.on('data', (chunk) => { size += chunk.length; if (size > limit) { fail(Object.assign(new Error('请求体过大'), { status: 413 })); return; } chunks.push(chunk); });
    req.on('end', () => { if (settled) return; settled = true; const text = Buffer.concat(chunks).toString('utf8').trim(); if (!text) { resolve({}); return; } try { const parsed = JSON.parse(text); resolve(parsed && typeof parsed === 'object' ? parsed : {}); } catch { reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 })); } });
    req.on('error', fail);
  });
}
async function listAvailableSkills(ctx) {
  let registry;
  try { registry = typeof ctx.get === 'function' ? ctx.get('skills') : ctx.skills; } catch { return undefined; }
  if (!registry || typeof registry.list !== 'function') return undefined;
  try {
    const entries = await registry.list();
    if (!Array.isArray(entries)) return [];
    return entries.filter(entry => entry && typeof entry.name === 'string').map(entry => ({ name: entry.name, description: typeof entry.description === 'string' ? entry.description : '' })).sort((a, b) => a.name.localeCompare(b.name));
  } catch { return undefined; }
}
function buildSkillsSettingsPayload(rawConfig, skills, ctx) {
  const config = resolveConfig(rawConfig);
  const resident = new Set(config.residentSkills);
  let canEdit = false;
  try { canEdit = Boolean(ctx.fiber && ctx.fiber.entry && typeof ctx.get === 'function' && ctx.get('configEditor')); } catch {}
  return { ok: true, skills: skills.map(skill => ({ name: skill.name, description: skill.description, resident: resident.has(skill.name) })), config: { enabled: config.enabled, searchTool: config.searchTool, residentSkills: config.residentSkills.slice() }, enabled: config.enabled && config.searchTool, canEdit };
}
function buildSkillsConfigUpdate(current, residentSkills, knownNames) {
  if (!Array.isArray(residentSkills)) throw Object.assign(new Error('residentSkills 必须是技能名数组'), { status: 400 });
  if (!(knownNames instanceof Set)) knownNames = new Set(Array.isArray(knownNames) ? knownNames : []);
  const selected = []; const seen = new Set();
  for (const raw of residentSkills) {
    if (typeof raw !== 'string') throw Object.assign(new Error('技能名必须是字符串'), { status: 400 });
    const name = raw.trim();
    if (!name || name.length > 120) throw Object.assign(new Error('技能名无效或过长'), { status: 400 });
    if (!knownNames.has(name)) throw Object.assign(new Error('未找到技能：' + name), { status: 400 });
    if (!seen.has(name)) { seen.add(name); selected.push(name); if (selected.length > MAX_RESIDENT_SKILLS) throw Object.assign(new Error('常驻技能数量过多'), { status: 400 }); }
  }
  return { ...(current && typeof current === 'object' ? current : {}), residentSkills: selected };
}
function makeSkillsSettingsHandler(ctx, rawConfig) {
  return async (req, res) => {
    if (!requireLoopback(req, res)) return;
    if (req.method === 'GET') {
      const skills = await listAvailableSkills(ctx);
      if (skills === undefined) { sendJson(res, 503, { ok: false, error: '技能目录服务不可用' }); return; }
      sendJson(res, 200, buildSkillsSettingsPayload(rawConfig, skills, ctx)); return;
    }
    if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
    let body;
    try { body = await readJsonBody(req); } catch (error) { sendJson(res, error.status || 400, { ok: false, error: error.message || String(error) }); return; }
    const entry = ctx.fiber && ctx.fiber.entry;
    let editor; try { editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined; } catch {}
    if (!entry || !editor || typeof editor.edit !== 'function') { sendJson(res, 503, { ok: false, error: '当前 DSH profile 不支持保存配置' }); return; }
    const skills = await listAvailableSkills(ctx);
    if (skills === undefined) { sendJson(res, 503, { ok: false, error: '技能目录服务不可用' }); return; }
    try {
      const updated = await editor.edit(entry, current => buildSkillsConfigUpdate(current, body.residentSkills, new Set(skills.map(skill => skill.name))));
      sendJson(res, 200, { ok: true, config: resolveConfig(updated) });
    } catch (error) { sendJson(res, Number.isInteger(error && error.status) ? error.status : 409, { ok: false, error: error && error.message ? error.message : String(error) }); }
  };
}
function registerSkillsSettingsRoutes(ctx, rawConfig) {
  if (typeof ctx.inject !== 'function') return;
  try {
    ctx.inject(['webServer'], function (wctx) {
      if (!wctx || typeof wctx.effect !== 'function') return;
      wctx.effect(function () {
        if (!wctx.webServer || typeof wctx.webServer.register !== 'function') return;
        const dispose = wctx.webServer.register({ kind: 'exact', path: SETTINGS_ROUTE, auth: 'anonymous', handler: makeSkillsSettingsHandler(ctx, rawConfig) });
        return function () { try { if (typeof dispose === 'function') dispose(); } catch {} };
      }, 'lazy-skills.settings');
    });
  } catch (error) { try { ctx.logger.warn('lazy-skills: settings route skipped: ' + errorSummary(error)); } catch {} }
}
function createSkillsSettingsTool(ctx, rawConfig) {
  return {
    name: 'lazy_skills_settings',
    description: 'Read or change skills kept visible in the condensed DeepSeek Harness skill catalog. Use action=get to inspect current settings; add/remove/set/reset updates persistent profile config via configEditor (never edits plugin source).',
    parameters: { type: 'object', additionalProperties: false, properties: { action: { type: 'string', enum: ['get', 'add', 'remove', 'set', 'reset'], description: 'get current settings; add/remove names; set full list; reset to none.' }, skills: { type: 'array', items: { type: 'string' }, description: 'Skill names for add/remove/set.' } }, required: ['action'] },
    isConcurrencySafe: () => false,
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: value && typeof value.text === 'string' ? value.text : JSON.stringify(value) }] },
    execute: async (args, exec) => {
      const action = args && typeof args.action === 'string' ? args.action : '';
      if ((action === 'add' || action === 'remove' || action === 'set') && (!args || !Array.isArray(args.skills))) {
        return { ok: false, error: 'skills must be an explicit array for action=' + action, text: 'Error: skills must be an explicit array (use skills: [] to clear)' };
      }
      const names = args && Array.isArray(args.skills) ? args.skills : [];
      const available = await listAvailableSkills(ctx);
      if (available === undefined) return { ok: false, error: '技能目录服务不可用', text: 'Error: 技能目录服务不可用' };
      if (action === 'get') {
        const cfg = resolveConfig(rawConfig);
        return { ok: true, enabled: cfg.enabled && cfg.searchTool, residentSkills: cfg.residentSkills.slice(), skills: available.map(skill => ({ ...skill, resident: cfg.residentSkills.includes(skill.name) })), text: 'Resident skills: ' + (cfg.residentSkills.join(', ') || '(none)') + '; available: ' + available.length };
      }
      if (!['add', 'remove', 'set', 'reset'].includes(action)) return { ok: false, error: 'unknown action', text: 'Error: action must be get/add/remove/set/reset' };
      const entry = ctx.fiber && ctx.fiber.entry;
      let editor; try { editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined; } catch {}
      if (!entry || !editor || typeof editor.edit !== 'function') return { ok: false, error: '当前 DSH profile 不支持保存配置', text: 'Error: configEditor unavailable' };
      const known = new Set(available.map(skill => skill.name));
      let updated;
      try {
        updated = await editor.edit(entry, current => {
          const cfg = resolveConfig(current);
          let selected;
          if (action === 'reset') selected = [];
          else if (action === 'add') selected = cfg.residentSkills.concat(names);
          else if (action === 'remove') { const drop = new Set(names); selected = cfg.residentSkills.filter(name => !drop.has(name)); }
          else selected = names;
          return buildSkillsConfigUpdate(current, selected, known);
        });
      } catch (error) { return { ok: false, error: error && error.message ? error.message : String(error), text: 'Error: ' + (error && error.message ? error.message : String(error)) }; }
      const cfg = resolveConfig(updated);
      return { ok: true, residentSkills: cfg.residentSkills.slice(), text: 'Resident skills updated: ' + (cfg.residentSkills.join(', ') || '(none)') };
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
  if (config.enabled && typeof ctx.tools?.register === 'function' && typeof ctx.get === 'function' && ctx.fiber && ctx.fiber.entry) {
    try {
      const registerSettings = () => ctx.tools.register(createSkillsSettingsTool(ctx, rawConfig));
      if (typeof ctx.effect === 'function') ctx.effect(registerSettings, 'lazy-skills.settings-tool');
      else registerSettings();
    } catch (error) { report(ctx.logger, 'warn', '[lazy-skills] settings tool registration failed: ' + errorSummary(error)); }
  }
  if (typeof ctx.on !== 'function') {
    report(ctx.logger, 'warn', 'lazy-skills: context has no event API; inactive');
    return;
  }
  registerSkillsSettingsRoutes(ctx, rawConfig);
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
  MAX_OFFSET_LIMIT,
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
  toSearchTokens,
  segmentWords,
  expandQueryTerms,
  SETTINGS_ROUTE,
  listAvailableSkills,
  buildSkillsSettingsPayload,
  buildSkillsConfigUpdate,
  createSkillsSettingsTool,
  buildEntryIndex,
  STOPWORDS,
  ALIASES,
  clipDescription,
  searchCatalog,
  renderSearchResult,
  createSearchTool,
  findVisibleCatalogEntries,
  hydrateCatalogCache,
};
