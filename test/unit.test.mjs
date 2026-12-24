import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, Config, __testing } from '../index.js';

const {
  DEFAULT_CONFIG,
  MAX_CACHED_AGENTS,
  MAX_RESULTS_LIMIT,
  MAX_OUTPUT_CHARS,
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
} = __testing;

function catalogMessage(entries, overrides = {}) {
  return {
    role: 'user',
    id: 'catalog-1',
    content: [{ type: 'text', text: '<system-reminder><available_skills>...</available_skills></system-reminder>' }],
    source: { kind: 'skill-catalog', form: 'catalog', entries },
    ...overrides,
  };
}

function decisionOf(...messages) {
  return { kind: 'enter', messages };
}

function makeHarness(rawConfig, options = {}) {
  let handler;
  let tool;
  const logs = [];
  const disposers = [];
  const ctx = {
    on(event, fn) { if (event === 'agent/pre-step') handler = fn; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
    tools: options.noTools ? undefined : {
      register(definition) {
        tool = definition;
        return () => { if (tool === definition) tool = undefined; };
      },
    },
    logger: {
      info: (...args) => logs.push(['info', ...args].join(' ')),
      warn: (...args) => logs.push(['warn', ...args].join(' ')),
    },
  };
  apply(ctx, rawConfig);
  return {
    logs,
    get tool() { return tool; },
    async run(payload, decision) {
      assert.equal(typeof handler, 'function', 'pre-step handler should be registered');
      return handler(payload, async () => decision);
    },
    dispose() { for (const d of disposers) d(); },
  };
}

test('config: defaults and validation', () => {
  assert.deepEqual(resolveConfig(), DEFAULT_CONFIG);
  assert.deepEqual(resolveConfig(null), DEFAULT_CONFIG);
  const custom = resolveConfig({ enabled: false, maxResults: 99, descriptionMaxLength: 5, searchTool: false, debug: true });
  assert.equal(custom.enabled, false);
  assert.equal(custom.maxResults, MAX_RESULTS_LIMIT);
  assert.equal(custom.descriptionMaxLength, DEFAULT_CONFIG.descriptionMaxLength);
  assert.equal(custom.searchTool, false);
  assert.equal(custom.debug, true);
  assert.equal(resolveConfig({ maxResults: -2 }).maxResults, 1);
  assert.equal(resolveConfig({ maxResults: 0 }).maxResults, 1);
  assert.equal(resolveConfig({ maxResults: '5' }).maxResults, DEFAULT_CONFIG.maxResults);
  assert.equal(resolveConfig({ descriptionMaxLength: 20 }).descriptionMaxLength, 20);
  assert.equal(resolveConfig({ descriptionMaxLength: 500 }).descriptionMaxLength, 500);
  assert.equal(resolveConfig({ enabled: 'false' }).enabled, true);
});

test('U1/U11: rewrites only catalog content and preserves all metadata', () => {
  const entries = [
    { name: 'pdf-tools', description: 'Extract text from PDF files.' },
    { name: 'office', description: 'Work with Word and Excel.' },
  ];
  const catalog = catalogMessage(entries, { extra: { keep: true } });
  const ordinary = { role: 'user', id: 'u1', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } };
  const invocation = { role: 'user', id: 'i1', content: [{ type: 'text', text: '<skill_content name="pdf-tools">body</skill_content>' }], source: { kind: 'skill-invocation', name: 'pdf-tools', form: 'instructions' } };
  const after = { role: 'user', id: 'u2', content: [{ type: 'text', text: 'next' }], source: { kind: 'user' } };
  const decision = decisionOf(ordinary, catalog, invocation, after);
  const cache = createCatalogCache();
  const out = transformDecision(decision, { agentKey: 'agent-a', cache, config: resolveConfig() });
  assert.notEqual(out, decision);
  assert.equal(out.kind, decision.kind);
  assert.equal(out.messages[0], ordinary);
  assert.equal(out.messages[2], invocation);
  assert.equal(out.messages[3], after);
  const rewritten = out.messages[1];
  assert.notEqual(rewritten, catalog);
  assert.equal(rewritten.role, catalog.role);
  assert.equal(rewritten.id, catalog.id);
  assert.deepEqual(rewritten.extra, { keep: true });
  assert.equal(rewritten.source, catalog.source);
  assert.deepEqual(rewritten.source, { kind: 'skill-catalog', form: 'catalog', entries });
  assert.equal(rewritten.content.length, 1);
  assert.equal(rewritten.content[0].type, 'text');
  assert.ok(rewritten.content[0].text.length < 150);
  assert.match(rewritten.content[0].text, /2 skills/);
  assert.match(rewritten.content[0].text, /skill_search/);
  assert.ok(rewritten.content[0].text.includes('User /skill still works'));
  assert.match(catalog.content[0].text, /available_skills/);
  assert.deepEqual(cache.get('agent-a'), entries);
  assert.ok(Object.isFrozen(cache.get('agent-a')));
});

test('U2: non-catalog messages are returned untouched', () => {
  const messages = [
    { role: 'user', id: 'u1', content: [{ type: 'text', text: 'plain user' }], source: { kind: 'user' } },
    { role: 'system', id: 's1', content: [{ type: 'text', text: 'system' }], source: { kind: 'system' } },
    { role: 'tool', id: 't1', content: [{ type: 'text', text: 'tool result' }], source: { kind: 'tool' } },
    { role: 'user', id: 'r1', content: [{ type: 'text', text: 'ctx' }], source: { kind: 'runtime-context', form: 'snapshot' } },
  ];
  const decision = decisionOf(...messages);
  const out = transformDecision(decision, { agentKey: 'agent-a', cache: createCatalogCache(), config: resolveConfig() });
  assert.equal(out, decision);
  assert.equal(out.messages[0], messages[0]);
  assert.equal(out.messages[3], messages[3]);
});

test('U3: reject decisions pass through before any rewrite', async () => {
  const decision = { kind: 'reject', messages: [catalogMessage([{ name: 'x', description: 'x' }])] };
  assert.equal(transformDecision(decision, { config: resolveConfig() }), decision);
  const harness = makeHarness({ debug: true });
  const out = await harness.run({ agent: { id: 'a1' } }, decision);
  assert.equal(out, decision);
  assert.deepEqual(harness.logs, []);
});

test('U4: enabled false leaves everything unchanged, silent, and unregistered', async () => {
  const decision = decisionOf(catalogMessage([{ name: 'pdf', description: 'pdf skill' }]));
  const original = decision.messages[0];
  const harness = makeHarness({ enabled: false, debug: true });
  assert.equal(harness.tool, undefined);
  const out = await harness.run({ agent: { id: 'a1' } }, decision);
  assert.equal(out, decision);
  assert.equal(out.messages[0], original);
  assert.match(original.content[0].text, /available_skills/);
  assert.deepEqual(harness.logs, []);
  assert.equal(transformDecision(decision, { config: resolveConfig({ enabled: false }) }), decision);
});

test('U5: no catalog messages is a no-op and never throws', async () => {
  const decision = decisionOf({ role: 'user', id: 'u1', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } });
  assert.equal(transformDecision(decision, { agentKey: 'a', cache: createCatalogCache(), config: resolveConfig() }), decision);
  assert.equal(transformDecision({ kind: 'enter', messages: [] }, { config: resolveConfig() }).messages.length, 0);
  const harness = makeHarness();
  const empty = { kind: 'enter', messages: [] };
  assert.equal(await harness.run({ agent: { id: 'a1' } }, empty), empty);
});

test('U6: per-agent cache is isolated, bounded, LRU, and clearable', () => {
  const a = [{ name: 'a1', description: 'A one' }, { name: 'a2', description: 'A two' }];
  const b = [{ name: 'b1', description: 'B one' }];
  const c = [{ name: 'c1', description: 'C one' }];
  const cache = createCatalogCache(2);
  cache.set('agent-a', a);
  cache.set('agent-b', b);
  assert.equal(cache.size, 2);
  assert.deepEqual(cache.keys(), ['agent-a', 'agent-b']);
  assert.deepEqual(cache.get('agent-a'), a);
  assert.deepEqual(cache.keys(), ['agent-b', 'agent-a']);
  assert.deepEqual(cache.get('agent-b'), b);
  assert.deepEqual(cache.keys(), ['agent-a', 'agent-b']);
  a[0].description = 'mutated';
  assert.equal(cache.get('agent-a')[0].description, 'A one');
  cache.set('agent-c', c);
  assert.equal(cache.size, 2);
  assert.deepEqual(cache.keys(), ['agent-a', 'agent-c']);
  assert.equal(cache.get('agent-b'), undefined);
  assert.deepEqual(cache.get('agent-c'), c);
  assert.equal(cache.delete('agent-c'), true);
  assert.equal(cache.delete('missing'), false);
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(MAX_CACHED_AGENTS, 128);
});

test('U6/U1: two agents get separate cache snapshots from real catalog messages', () => {
  const cache = createCatalogCache();
  const config = resolveConfig();
  const ma = catalogMessage([{ name: 'a', description: 'alpha' }], { id: 'cat-a' });
  const mb = catalogMessage([{ name: 'b', description: 'beta' }], { id: 'cat-b' });
  transformDecision(decisionOf(ma), { agentKey: agentCacheKey({ session: { id: 'session-a' }, id: 'ignored' }), cache, config });
  transformDecision(decisionOf(mb), { agentKey: agentCacheKey({ id: 'session-b' }), cache, config });
  assert.deepEqual(cache.get('session-a'), [{ name: 'a', description: 'alpha' }]);
  assert.deepEqual(cache.get('session-b'), [{ name: 'b', description: 'beta' }]);
  assert.equal(agentCacheKey({ session: { id: 'preferred' }, id: 'fallback' }), 'preferred');
  assert.equal(agentCacheKey({ id: 'fallback' }), 'fallback');
  assert.equal(agentCacheKey({}), undefined);
  assert.equal(agentCacheKey(null), undefined);
  assert.deepEqual(readCatalogEntries({ kind: 'skill-catalog', entries: [{ name: 'x', description: 'y' }] }), [{ name: 'x', description: 'y' }]);
  assert.equal(readCatalogEntries({ kind: 'skill-catalog', entries: [{ name: '', description: 'y' }] }), undefined);
});

test('debug logs counts only and bad schemas are left untouched', async () => {
  const entries = [{ name: 'secret-name', description: 'private description' }];
  const decision = decisionOf(catalogMessage(entries));
  const harness = makeHarness({ debug: true });
  const out = await harness.run({ agent: { id: 'a1' } }, decision);
  assert.notEqual(out, decision);
  assert.ok(harness.logs.some(line => line.includes('[lazy-skills] rewrote 1 catalog message(s), 1 entries')));
  assert.ok(harness.logs.every(line => !line.includes('secret-name') && !line.includes('private description')));
  const malformed = decisionOf(catalogMessage([{ name: 'ok', description: 'fine' }, { name: '', description: 'bad' }]));
  assert.equal(transformDecision(malformed, { config: resolveConfig({ debug: true }), cache: createCatalogCache() }), malformed);
  const weird = decisionOf({ role: 'user', id: 'c', content: [], source: { kind: 'skill-catalog', entries: 'nope' } });
  assert.equal(transformDecision(weird, { config: resolveConfig() }), weird);
});

test('U10: rewrite exceptions fail open to the original decision', async () => {
  let reads = 0;
  const source = { kind: 'skill-catalog', form: 'catalog', entries: [{ name: 'pdf', description: 'pdf skill' }] };
  const message = { role: 'user', id: 'cat-boom', content: [{ type: 'text', text: 'original catalog' }], extra: { keep: true } };
  Object.defineProperty(message, 'source', { enumerable: true, get() { reads += 1; if (reads === 1) return source; throw new Error('source getter boom'); } });
  const decision = decisionOf(message);
  const harness = makeHarness({ debug: true });
  const out = await harness.run({ agent: { id: 'agent-a' } }, decision);
  assert.equal(out, decision, 'handler must return original decision on error');
  assert.equal(out.messages[0], message);
  assert.ok(harness.logs.some(line => line.includes('[lazy-skills] catalog rewrite failed; kept original: source getter boom')));
  assert.ok(harness.logs.every(line => !line.includes('original catalog')));
  const quiet = makeHarness({ debug: false });
  reads = 0;
  const outQuiet = await quiet.run({ agent: { id: 'agent-a' } }, decision);
  assert.equal(outQuiet, decision);
  assert.deepEqual(quiet.logs, []);
});

test('U11: explicit /skill invocation messages are never rewritten', () => {
  const invocation = { role: 'user', id: 'skill-1', content: [{ type: 'text', text: '<skill_content name="dsh-doc">full body</skill_content>' }], source: { kind: 'skill-invocation', name: 'dsh-doc', form: 'instructions' } };
  const decision = decisionOf(invocation);
  const out = transformDecision(decision, { agentKey: 'a', cache: createCatalogCache(), config: resolveConfig() });
  assert.equal(out, decision);
  assert.equal(out.messages[0], invocation);
  assert.match(out.messages[0].content[0].text, /full body/);
});

test('short prompt budget', () => {
  for (const count of [0, 1, 51, 78]) assert.ok(catalogPrompt(count).length < 150, `prompt for ${count} is ${catalogPrompt(count).length}`);
  assert.match(catalogPrompt(0), /0 skills/);
  assert.match(catalogPrompt(1), /1 skill\)/);
  assert.match(catalogPrompt(51), /51 skills/);
  assert.match(catalogPrompt(78), /78 skills/);
  assert.ok(catalogPrompt(78).includes('User /skill still works'));
});

test('U12: skill_search registration, renderer, and short schema budget', () => {
  const harness = makeHarness();
  const tool = harness.tool;
  assert.ok(tool, 'skill_search should be registered');
  assert.equal(tool.name, 'skill_search');
  const serialized = JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters, output: { schema: tool.output.schema } });
  assert.ok(serialized.length < 1024, `serialized skill_search schema is ${serialized.length} chars`);
  assert.equal(tool.parameters.additionalProperties, false);
  assert.ok(!('minimum' in tool.parameters.properties.limit) && !('maximum' in tool.parameters.properties.limit));
  assert.match(tool.parameters.properties.limit.description, /max 20/);
  assert.equal(typeof tool.output.render, 'function');
  const rendered = tool.output.render({}, { total: 1, matched: 1, matches: [{ name: 'pdf', description: 'PDF helper' }] });
  assert.equal(rendered[0].type, 'text');
  assert.match(rendered[0].text, /matches: 1 of 1/);
  assert.match(rendered[0].text, /1\. pdf — PDF helper/);
  const text = renderSearchResult({ total: 2, matched: 0, matches: [] });
  assert.match(text, /No matching skills in 2 cached skills/);
});

test('searchTool false disables registration and catalog compression with a warning', async () => {
  const decision = decisionOf(catalogMessage([{ name: 'pdf', description: 'pdf skill' }]));
  const harness = makeHarness({ searchTool: false, debug: true });
  assert.equal(harness.tool, undefined);
  const out = await harness.run({ agent: { id: 'a1' } }, decision);
  assert.equal(out, decision);
  assert.ok(harness.logs.some(line => line.includes('searchTool is disabled; catalog compression is disabled too')));
});

test('registration failure fails open and leaves catalog unchanged', async () => {
  let handler;
  const logs = [];
  const ctx = {
    on(event, fn) { if (event === 'agent/pre-step') handler = fn; },
    effect(fn) { return fn(); },
    tools: { register() { throw new Error('register boom'); } },
    logger: { info: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) },
  };
  apply(ctx, { debug: true });
  const decision = decisionOf(catalogMessage([{ name: 'pdf', description: 'pdf skill' }]));
  const out = await handler({ agent: { id: 'a1' } }, async () => decision);
  assert.equal(out, decision);
  assert.ok(logs.some(line => line.includes('skill_search registration failed; catalog left unchanged: register boom')));
});

test('U7: deterministic ranking, case/separator normalization, limit, and no-query order', async () => {
  const entries = [
    { name: 'pdf-tools', description: 'Extract PDF text' },
    { name: 'pdf', description: 'The PDF helper' },
    { name: 'my-pdf-reader', description: 'Read PDFs' },
    { name: 'office', description: 'Work with PDF and Word documents' },
    { name: 'alpha', description: 'Unrelated things' },
  ];
  const harness = makeHarness();
  const agent = { id: 'agent-a' };
  await harness.run({ agent }, decisionOf(catalogMessage(entries)));
  const search = args => harness.tool.execute(args, { agent });
  let result = await search({ queries: ['pdf'] });
  assert.equal(result.total, 5);
  assert.equal(result.matched, 4);
  assert.deepEqual(result.matches.map(m => m.name), ['pdf', 'pdf-tools', 'my-pdf-reader', 'office']);
  const text = harness.tool.output.render({}, result)[0].text;
  assert.match(text, /matches: 4 of 5/);
  assert.ok(!text.includes('alpha'));
  result = await search({ queries: ['PDF_TOOLS'] });
  assert.equal(result.matches[0].name, 'pdf-tools');
  result = await search({ queries: ['pdf'], limit: 2 });
  assert.deepEqual(result.matches.map(m => m.name), ['pdf', 'pdf-tools']);
  result = await search({ queries: ['pdf'], limit: 0 });
  assert.equal(result.matches.length, 1);
  result = await search({ limit: 2 });
  assert.deepEqual(result.matches.map(m => m.name), ['alpha', 'my-pdf-reader']);
  assert.equal(result.matched, 5);
});

test('U7: multi-query description hits, namePrefix, and 20-result cap', async () => {
  const entries = [
    { name: 'word-helper', description: 'Writing utilities' },
    { name: 'office', description: 'PDF and Word documents' },
    { name: 'pdf-tools', description: 'PDF utilities' },
    { name: 'zzz', description: 'nothing' },
  ];
  const harness = makeHarness({ maxResults: 2 });
  const agent = { id: 'agent-a' };
  await harness.run({ agent }, decisionOf(catalogMessage(entries)));
  const search = args => harness.tool.execute(args, { agent });
  let result = await search({});
  assert.deepEqual(result.matches.map(m => m.name), ['office', 'pdf-tools']);
  result = await search({ queries: ['pdf word'] });
  assert.equal(result.matched, 3);
  assert.deepEqual(result.matches.map(m => m.name), ['office', 'pdf-tools']);
  result = await search({ queries: ['pdf word'], limit: 3 });
  assert.deepEqual(result.matches.map(m => m.name), ['office', 'pdf-tools', 'word-helper']);
  result = await search({ namePrefix: 'PDF' });
  assert.deepEqual(result.matches.map(m => m.name), ['pdf-tools']);
  const many = Array.from({ length: 25 }, (_, i) => ({ name: `skill-${String(i + 1).padStart(2, '0')}`, description: 'bulk' }));
  const harness2 = makeHarness({ maxResults: 20 });
  const agent2 = { id: 'agent-b' };
  await harness2.run({ agent: agent2 }, decisionOf(catalogMessage(many)));
  result = await harness2.tool.execute({ queries: ['skill'], limit: 99 }, { agent: agent2 });
  assert.equal(result.matches.length, 20);
  assert.equal(result.matches[0].name, 'skill-01');
  assert.equal(result.matches[19].name, 'skill-20');
});

test('U8: missing cache, no matches, empty catalog, and unknown agents return honest empty results', async () => {
  const harness = makeHarness();
  const agent = { id: 'agent-empty' };
  let result = await harness.tool.execute({ queries: ['x'] }, { agent });
  assert.equal(result.cache, 'missing');
  assert.deepEqual(result.matches, []);
  assert.match(harness.tool.output.render({}, result)[0].text, /No cached skill catalog for this session yet/);
  await harness.run({ agent }, decisionOf(catalogMessage([{ name: 'pdf', description: 'PDF tool' }])));
  result = await harness.tool.execute({ queries: ['zzzz'] }, { agent });
  assert.equal(result.matches.length, 0);
  assert.equal(result.total, 1);
  assert.match(harness.tool.output.render({}, result)[0].text, /No matching skills in 1 cached skills/);
  const emptyAgent = { id: 'agent-zero' };
  await harness.run({ agent: emptyAgent }, decisionOf(catalogMessage([])));
  result = await harness.tool.execute({}, { agent: emptyAgent });
  assert.equal(result.total, 0);
  assert.deepEqual(result.matches, []);
  assert.match(harness.tool.output.render({}, result)[0].text, /cached skill catalog is empty/);
  result = await harness.tool.execute({}, { agent: { id: 'unknown' } });
  assert.equal(result.cache, 'missing');
  result = await harness.tool.execute({}, {});
  assert.equal(result.cache, 'missing');
  assert.equal(renderSearchResult(null), 'No skill search result.');
});

test('U9: description truncation and no extra fields or skill bodies leak', async () => {
  const description = 'Long   description ' + 'x'.repeat(100);
  const harness = makeHarness({ descriptionMaxLength: 20 });
  const agent = { id: 'agent-trunc' };
  await harness.run({ agent }, decisionOf(catalogMessage([{ name: 'long-skill', description, content: 'secret body', provider: 'x' }])));
  const result = await harness.tool.execute({ queries: ['long'] }, { agent });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].name, 'long-skill');
  assert.ok(result.matches[0].description.length <= 20);
  assert.ok(result.matches[0].description.endsWith('...'));
  assert.deepEqual(Object.keys(result.matches[0]).sort(), ['description', 'name']);
  assert.ok(!JSON.stringify(result).includes('secret body'));
  assert.ok(!harness.tool.output.render({}, result)[0].text.includes('x'.repeat(30)));
  assert.equal(clipDescription('  a   b  ', 20), 'a b');
});

test('output budget stays under 2000 characters and reports matched count', async () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ name: `skill-${String(i + 1).padStart(2, '0')}-${'n'.repeat(30)}`, description: 'd'.repeat(300) }));
  const harness = makeHarness({ maxResults: 20, descriptionMaxLength: 140 });
  const agent = { id: 'agent-budget' };
  await harness.run({ agent }, decisionOf(catalogMessage(entries)));
  const result = await harness.tool.execute({}, { agent });
  assert.ok(result.matches.length > 0);
  assert.equal(result.matched, 30);
  const text = harness.tool.output.render({}, result)[0].text;
  assert.ok(text.length <= MAX_OUTPUT_CHARS, `result text is ${text.length} chars`);
  assert.match(text, /matched/);
});

test('searchCatalog pure helpers and disposal', () => {
  assert.equal(normalizeName('PDF_Tools-v2'), 'pdftoolsv2');
  const cache = createCatalogCache();
  cache.set('a', [{ name: 'alpha', description: 'first' }]);
  const tool = createSearchTool({ cache, config: resolveConfig() });
  assert.equal(tool.name, 'skill_search');
  const result = searchCatalog(cache.get('a'), { queries: ['alpha'] }, resolveConfig());
  assert.equal(result.matches[0].name, 'alpha');
  const harness = makeHarness();
  assert.ok(harness.tool);
  harness.dispose();
  assert.equal(harness.tool, undefined);
});

test('old-session hydration: reads newest visible catalog and ignores hidden older copies', () => {
  const oldEntries = [{ name: 'old', description: 'Old skill' }];
  const newEntries = [{ name: 'office', description: 'Office files' }, { name: 'pdf', description: 'PDF tools' }];
  const events = [
    { seq: 0, type: 'user/message', data: catalogMessage(oldEntries) },
    { seq: 1, type: 'user/message', data: catalogMessage(newEntries, { id: 'catalog-new' }) },
    { seq: 2, type: 'assistant/message', data: {} },
  ];
  const session = { seq: 3, surface: { nodes: [1, 2] }, eventAt(seq) { return events.find(e => e.seq === seq); } };
  assert.deepEqual(findVisibleCatalogEntries(session), newEntries);
  const cache = createCatalogCache();
  assert.equal(hydrateCatalogCache(cache, 'agent-old', session), true);
  assert.deepEqual(cache.get('agent-old'), newEntries);
  assert.equal(hydrateCatalogCache(cache, 'agent-old', session), false);
});

test('old-session pre-step fills cache so skill_search works without a new catalog message', async () => {
  const entries = [{ name: 'office', description: 'Office files' }, { name: 'pdf', description: 'PDF tools' }];
  const event = { seq: 5, type: 'user/message', data: catalogMessage(entries) };
  const session = { seq: 6, surface: { nodes: [5] }, eventAt(seq) { return seq === 5 ? event : undefined; } };
  const agent = { id: 'agent-resumed', session };
  const harness = makeHarness();
  const decision = decisionOf({ role: 'user', id: 'u1', content: [{ type: 'text', text: 'hello again' }], source: { kind: 'user' } });
  const out = await harness.run({ agent }, decision);
  assert.equal(out, decision);
  const result = await harness.tool.execute({ queries: ['office'] }, { agent });
  assert.equal(result.cache, undefined);
  assert.equal(result.matches[0].name, 'office');
  assert.equal(result.total, 2);
});

test('old-session hydration: a new catalog in the decision overrides the hydrated snapshot', async () => {
  const oldEntries = [{ name: 'old-skill', description: 'Old entry' }];
  const newEntries = [{ name: 'new-skill', description: 'New entry' }];
  const oldEvent = { seq: 3, type: 'user/message', data: catalogMessage(oldEntries) };
  const session = { seq: 4, surface: { nodes: [3] }, eventAt(seq) { return seq === 3 ? oldEvent : undefined; } };
  const agent = { id: 'agent-override', session };
  const harness = makeHarness();
  const decision = decisionOf(catalogMessage(newEntries, { id: 'catalog-current' }));
  const out = await harness.run({ agent }, decision);
  assert.notEqual(out, decision);
  assert.match(out.messages[0].content[0].text, /1 skill\)/);
  const fresh = await harness.tool.execute({ queries: ['new'] }, { agent });
  assert.equal(fresh.matches[0].name, 'new-skill');
  const stale = await harness.tool.execute({ queries: ['old'] }, { agent });
  assert.equal(stale.matches.length, 0);
});

test('old-session hydration: malformed session fails open and no visible catalog stays missing', async () => {
  assert.equal(findVisibleCatalogEntries(null), undefined);
  assert.equal(findVisibleCatalogEntries({}), undefined);
  assert.equal(findVisibleCatalogEntries({ seq: 1, surface: { nodes: [0] }, eventAt() { throw new Error('broken session'); } }), undefined);
  const brokenSession = { seq: 2, surface: { nodes: [1] }, eventAt() { throw new Error('broken session'); } };
  const harness = makeHarness({ debug: true });
  const decision = decisionOf({ role: 'user', id: 'u1', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } });
  const brokenAgent = { id: 'agent-broken', session: brokenSession };
  assert.equal(await harness.run({ agent: brokenAgent }, decision), decision);
  const brokenResult = await harness.tool.execute({}, { agent: brokenAgent });
  assert.equal(brokenResult.cache, 'missing');
  const userEvent = { seq: 7, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'plain' }] } };
  const noCatalogSession = { seq: 8, surface: { nodes: [7] }, eventAt(seq) { return seq === 7 ? userEvent : undefined; } };
  const noCatalogAgent = { id: 'agent-no-catalog', session: noCatalogSession };
  assert.equal(await harness.run({ agent: noCatalogAgent }, decision), decision);
  const noCatalogResult = await harness.tool.execute({}, { agent: noCatalogAgent });
  assert.equal(noCatalogResult.cache, 'missing');
});

test('on-demand hydration: skill_search reads visible session catalog without pre-step', async () => {
  const entries = [{ name: 'office', description: 'Office files' }, { name: 'pdf', description: 'PDF tools' }];
  const event = { seq: 2, type: 'user/message', data: catalogMessage(entries) };
  const session = { seq: 3, surface: { nodes: [2] }, eventAt(seq) { return seq === 2 ? event : undefined; } };
  const agent = { id: 'agent-direct', session };
  const cache = createCatalogCache();
  const tool = createSearchTool({ cache, config: resolveConfig() });
  const result = await tool.execute({ queries: ['office'] }, { agent });
  assert.equal(result.cache, undefined);
  assert.equal(result.matches[0].name, 'office');
  assert.deepEqual(cache.get('agent-direct'), entries);
  const broken = { id: 'broken-direct', session: { seq: 1, surface: { nodes: [0] }, eventAt() { throw new Error('x'); } } };
  const empty = await tool.execute({ queries: ['x'] }, { agent: broken });
  assert.equal(empty.cache, 'missing');
  const noAgent = await tool.execute({}, {});
  assert.equal(noAgent.cache, 'missing');
});

test('search enhancements: camelCase, Chinese multi-word tokens, and one-edit typo fallback', () => {
  const entries = [
    { name: 'alpha', description: 'PDF tools for reports' },
    { name: 'office', description: '办公文档处理与表格' },
    { name: 'writer', description: 'Writing utilities' },
  ];
  const config = resolveConfig({ descriptionMaxLength: 100 });
  let result = searchCatalog(entries, { queries: ['PDFTools'] }, config);
  assert.deepEqual(result.matches.map(m => m.name), ['alpha']);
  result = searchCatalog(entries, { queries: ['办公 文档'] }, config);
  assert.equal(result.matches[0].name, 'office');
  result = searchCatalog(entries, { queries: ['offce'] }, config);
  assert.deepEqual(result.matches.map(m => m.name), ['office']);
  result = searchCatalog(entries, { queries: ['zzzz'] }, config);
  assert.equal(result.matches.length, 0);
});

test('Config standard schema validates values and fills defaults', () => {
  const schema = Config['~standard'];
  assert.equal(schema.version, 1);
  assert.deepEqual(schema.validate({}).value, DEFAULT_CONFIG);
  assert.deepEqual(schema.validate({ enabled: false, maxResults: 5, descriptionMaxLength: 80, searchTool: false, debug: true }).value, { enabled: false, maxResults: 5, descriptionMaxLength: 80, searchTool: false, debug: true });
  assert.ok(Array.isArray(schema.validate('bad').issues));
  assert.ok(schema.validate({ maxResults: 0 }).issues.length > 0);
  assert.ok(schema.validate({ descriptionMaxLength: 600 }).issues.length > 0);
  assert.ok(schema.validate({ enabled: 'yes' }).issues.length > 0);
  assert.ok(schema.validate({ extra: true }).issues.length > 0);
});

test('package engines accept DSH 0.3 rc and 0.4 alpha', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0');
  assert.equal(pkg.version, '0.3.0');
});
