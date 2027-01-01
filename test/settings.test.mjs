import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { apply, Config, __testing } from '../index.js';

const { resolveConfig, transformDecision, createCatalogCache, SETTINGS_ROUTE, buildSkillsSettingsPayload, buildSkillsConfigUpdate, createSkillsSettingsTool } = __testing;

const entries = [
  { name: 'office', description: 'Work with Word and Excel.' },
  { name: 'pdf-tools', description: 'Extract text from PDF files.' },
];

function catalogMessage() {
  return { role: 'user', id: 'catalog-1', content: [{ type: 'text', text: '<available_skills>...</available_skills>' }], source: { kind: 'skill-catalog', form: 'catalog', entries } };
}

function makeCtx() {
  const routes = [];
  const tools = {};
  const state = { current: { enabled: true, searchTool: true, residentSkills: ['pdf-tools'] }, edited: null };
  const skills = {
    list: async () => entries.map((entry) => ({ name: entry.name, description: entry.description })),
  };
  const editor = {
    edit: async (_entry, fn) => {
      state.edited = fn(state.current);
      state.current = state.edited;
      return state.edited;
    },
  };
  const ctx = {
    effect: (fn) => fn(),
    on: () => () => {},
    logger: { info() {}, warn() {} },
    tools: { register(definition) { tools[definition.name] = definition; return () => { delete tools[definition.name]; }; } },
    get: (key) => key === 'skills' ? skills : key === 'configEditor' ? editor : undefined,
    fiber: { entry: { id: 'lazy-skills' } },
    inject: (names, cb) => {
      if (names.includes('webServer')) cb({ effect: (fn) => fn(), webServer: { register(route) { routes.push(route); return () => {}; } } });
    },
  };
  return { ctx, routes, tools, state };
}

function request(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = SETTINGS_ROUTE;
  req.headers = { host: '127.0.0.1:60260', origin: 'http://127.0.0.1:60260' };
  req.socket = { remoteAddress: '127.0.0.1' };
  return req;
}

function response() {
  return { status: 0, body: '', writeHead(status) { this.status = status; }, end(payload) { this.body = payload || ''; } };
}

test('residentSkills config is normalized and schema-validated', () => {
  assert.deepEqual(resolveConfig({ residentSkills: [' office ', 'office', 'pdf-tools', 3] }).residentSkills, ['office', 'pdf-tools']);
  assert.deepEqual(resolveConfig({ residentSkills: 'office' }).residentSkills, []);
  const schema = Config['~standard'];
  assert.ok(schema.validate({ residentSkills: ['office'] }).value);
  assert.ok(schema.validate({ residentSkills: 'office' }).issues.length > 0);
  assert.ok(schema.validate({ residentSkills: [''] }).issues.length > 0);
});

test('resident skills stay visible in the condensed catalog while other skills remain hidden', () => {
  const decision = { kind: 'enter', messages: [catalogMessage()] };
  const out = transformDecision(decision, { agentKey: 'agent-a', cache: createCatalogCache(), config: resolveConfig({ residentSkills: ['office'] }) });
  const text = out.messages[0].content[0].text;
  assert.match(text, /Skill catalog hidden \(2 skills\)/);
  assert.match(text, /Resident skills \(kept visible\)/);
  assert.match(text, /- office: Work with Word and Excel\./);
  assert.doesNotMatch(text, /pdf-tools:/);
});

test('skills settings payload and config update validate persistent changes', () => {
  const payload = buildSkillsSettingsPayload({ residentSkills: ['office'] }, entries, makeCtx().ctx);
  assert.equal(payload.ok, true);
  assert.equal(payload.skills.find((skill) => skill.name === 'office').resident, true);
  assert.equal(payload.skills.find((skill) => skill.name === 'pdf-tools').resident, false);
  const next = buildSkillsConfigUpdate({ enabled: true, residentSkills: ['office'], debug: true }, ['pdf-tools'], new Set(['office', 'pdf-tools']));
  assert.deepEqual(next.residentSkills, ['pdf-tools']);
  assert.equal(next.debug, true);
  assert.throws(() => buildSkillsConfigUpdate({}, ['missing'], new Set(['office'])), (error) => error.status === 400);
  assert.throws(() => buildSkillsConfigUpdate({}, 'office', new Set(['office'])), (error) => error.status === 400);
});

test('skills settings route GET/POST and settings tool use configEditor', async () => {
  const { ctx, routes, tools, state } = makeCtx();
  apply(ctx, { enabled: true, searchTool: true, residentSkills: ['pdf-tools'] });
  assert.ok(routes.some((route) => route.path === SETTINGS_ROUTE));
  assert.ok(tools.lazy_skills_settings);
  const route = routes.find((item) => item.path === SETTINGS_ROUTE);

  let res = response();
  await route.handler(request('GET'), res);
  assert.equal(res.status, 200);
  const got = JSON.parse(res.body);
  assert.equal(got.ok, true);
  assert.equal(got.skills.length, 2);
  assert.equal(got.skills.find((skill) => skill.name === 'pdf-tools').resident, true);

  res = response();
  await route.handler(request('POST', { residentSkills: ['office'] }), res);
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.body).ok, true);
  assert.deepEqual(state.edited.residentSkills, ['office']);
  assert.equal(state.edited.searchTool, true);

  res = response();
  await route.handler(request('POST', { residentSkills: ['does-not-exist'] }), res);
  assert.equal(res.status, 400);
  assert.equal(JSON.parse(res.body).ok, false);

  const toolResult = await tools.lazy_skills_settings.execute({ action: 'add', skills: ['pdf-tools'] }, {});
  assert.equal(toolResult.ok, true);
  assert.deepEqual(toolResult.residentSkills, ['office', 'pdf-tools']);
  const resetResult = await tools.lazy_skills_settings.execute({ action: 'reset' }, {});
  assert.equal(resetResult.ok, true);
  assert.deepEqual(resetResult.residentSkills, []);

  const editsBefore = state.edited;
  const missing = await tools.lazy_skills_settings.execute({ action: 'set' }, {});
  assert.equal(missing.ok, false);
  assert.match(missing.error, /explicit array/);
  assert.strictEqual(state.edited, editsBefore);
  const clear = await tools.lazy_skills_settings.execute({ action: 'set', skills: [] }, {});
  assert.equal(clear.ok, true);
  assert.deepEqual(clear.residentSkills, []);
});

test('enabled false registers neither skill_search nor the settings tool on a full host', () => {
  const { ctx, tools } = makeCtx();
  apply(ctx, { enabled: false });
  assert.equal(tools.skill_search, undefined);
  assert.equal(tools.lazy_skills_settings, undefined);
});
