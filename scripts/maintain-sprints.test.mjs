import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lisbonDate, maintainSprints, planSprints } from './maintain-sprints.mjs';

for (const [name, overrides, message] of [
  ['missing credential', { PROJECTS_TOKEN: '' }, /PROJECTS_TOKEN is missing.*Actions secret/],
  ['blank credential', { PROJECTS_TOKEN: '   ' }, /PROJECTS_TOKEN is missing/],
  ['missing owner', { PROJECT_OWNER: '' }, /PROJECT_OWNER is missing/],
  ['invalid project number', { PROJECT_NUMBER: 'invalid' }, /PROJECT_NUMBER must be a positive integer/],
]) test(`CLI explains setup failure without exposing a credential: ${name}`, () => {
  const token = 'synthetic-credential-never-log';
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./maintain-sprints.mjs', import.meta.url)), '--dry-run'], {
    env: { ...process.env, PROJECTS_TOKEN: token, PROJECT_OWNER: 'Example', PROJECT_NUMBER: '1', ...overrides },
    encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, message);
  assert.equal(result.stdout, '');
  assert.ok(!result.stderr.includes(token));
});

const config = () => ({ duration: 14, startDay: 1,
  completedIterations: [
    { id: 'zero', title: 'Sprint 0 — Foundation', startDate: '2026-10-05', duration: 14 },
    { id: 'one', title: 'Sprint 1', startDate: '2026-10-19', duration: 14 },
    { id: 'two', title: 'Sprint 2', startDate: '2026-11-02', duration: 14 },
  ],
  iterations: [{ id: 'three', title: 'Sprint 3', startDate: '2026-12-07', duration: 14 }],
});

test('preserves history, IDs and the planned break across the year boundary', () => {
  const original = config();
  const snapshot = structuredClone(original);
  const plan = planSprints(original, '2026-12-07');
  assert.deepEqual(plan.existing, [...original.completedIterations, ...original.iterations]);
  assert.deepEqual(plan.additions, [
    { title: 'Sprint 4', startDate: '2026-12-21', duration: 14 },
    { title: 'Sprint 5', startDate: '2027-01-04', duration: 14 },
  ]);
  assert.deepEqual(original, snapshot);
});

test('repeated runs do not duplicate iterations; next boundary adds one', () => {
  const original = config();
  const plan = planSprints(original, '2026-12-07');
  original.iterations.push(...plan.additions.map((item, index) => ({ ...item, id: `new-${index}` })));
  assert.equal(planSprints(original, '2026-12-20').additions.length, 0);
  assert.deepEqual(planSprints(original, '2026-12-21').additions, [
    { title: 'Sprint 6', startDate: '2027-01-18', duration: 14 },
  ]);
});

test('catches up after missed runs without rewriting old iterations', () => {
  const plan = planSprints(config(), '2027-02-01');
  assert.equal(plan.additions.at(-1).startDate, '2027-03-01');
  assert.equal(plan.additions.filter(item => item.startDate > '2027-02-01').length, 2);
  assert.equal(plan.existing[0].id, 'zero');
});

test('uses Lisbon calendar dates at DST and UTC day boundaries', () => {
  assert.equal(lisbonDate(new Date('2027-07-01T23:30:00Z')), '2027-07-02');
  assert.equal(lisbonDate(new Date('2026-12-07T23:30:00Z')), '2026-12-07');
});

for (const [name, mutate] of [
  ['different cadence', value => { value.duration = 7; }],
  ['missing ID', value => { delete value.iterations[0].id; }],
  ['duplicate ID', value => { value.iterations[0].id = 'zero'; }],
  ['overlap', value => { value.iterations[0].startDate = '2026-11-10'; }],
  ['invalid date', value => { value.iterations[0].startDate = '2026-02-30'; }],
  ['invalid duration', value => { value.iterations[0].duration = 0; }],
  ['unrecognized title', value => { value.iterations[0].title = 'Manual iteration'; }],
  ['empty field', value => { value.iterations = []; value.completedIterations = []; }],
]) test(`fails safely for ${name}`, () => {
  const value = config(); mutate(value);
  assert.throws(() => planSprints(value, '2026-12-07'));
});

test('bounds catch-up for unexpectedly stale fields', () => {
  assert.throws(() => planSprints(config(), '2040-01-01'), /manual review/);
});

function api({ changed = false, corrupt = false, denied = false, paginated = false, missing = false } = {}) {
  let state = config();
  let reads = 0;
  const writes = [];
  const graphql = async (query, variables) => {
    if (denied) throw new Error('Access denied');
    if (query.startsWith('mutation')) {
      writes.push(structuredClone(variables.input));
      const iterations = variables.input.iterationConfiguration.iterations.map((item, index) => ({ ...item, id: item.id || `generated-${index}` }));
      if (corrupt) iterations[0].id = 'lost-id';
      state = { duration: 14, startDay: 1, completedIterations: iterations.slice(0, 3), iterations: iterations.slice(3) };
      return { updateProjectV2Field: {} };
    }
    if (++reads === 2 && changed) state.iterations[0].title += ' edited';
    return { organization: { projectV2: missing ? null : { fields: { pageInfo: { hasNextPage: paginated }, nodes: [{ id: 'field', name: 'Sprint', configuration: structuredClone(state) }] } } } };
  };
  return { graphql, writes };
}
const run = (mock, apply = true) => maintainSprints({ graphql: mock.graphql, owner: 'Example', projectNumber: 1, today: '2026-12-07', apply, log: () => {} });

test('dry run never writes', async () => {
  const mock = api(); await run(mock, false);
  assert.equal(mock.writes.length, 0);
});

test('API update retains completed IDs and verifies the result; rerun is a no-op', async () => {
  const mock = api(); await run(mock);
  assert.equal(mock.writes.length, 1);
  assert.equal(mock.writes[0].fieldId, 'field');
  assert.deepEqual(mock.writes[0].iterationConfiguration.iterations.slice(0, 3), config().completedIterations);
  await run(mock);
  assert.equal(mock.writes.length, 1);
});

test('concurrent configuration edit stops before mutation', async () => {
  const mock = api({ changed: true });
  await assert.rejects(run(mock), /changed during planning/);
  assert.equal(mock.writes.length, 0);
});

test('loss of an existing ID is detected after mutation', async () => {
  await assert.rejects(run(api({ corrupt: true })), /Post-write verification failed/);
});

for (const option of ['denied', 'paginated', 'missing']) test(`inaccessible or incomplete API data fails before mutation: ${option}`, async () => {
  const mock = api({ [option]: true });
  await assert.rejects(run(mock));
  assert.equal(mock.writes.length, 0);
});
