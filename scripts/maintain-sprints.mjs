import { pathToFileURL } from 'node:url';

const DAY = 86_400_000;
const date = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid ISO calendar date');
  }
  return Date.parse(value);
};
const iso = value => new Date(value).toISOString().slice(0, 10);
const fields = 'id title startDate duration';
const configuration = `duration startDay iterations { ${fields} } completedIterations { ${fields} }`;
const normalize = config => [...config.completedIterations, ...config.iterations]
  .map(({ id, title, startDate, duration }) => ({ id, title, startDate, duration }))
  .sort((a, b) => a.startDate.localeCompare(b.startDate));
const fingerprint = config => JSON.stringify({ duration: config.duration, startDay: config.startDay, iterations: normalize(config) });

// GitHub replaces the entire configuration. Preserve IDs, completed entries and breaks.
export function planSprints(config, today) {
  const now = date(today);
  if (config.duration !== 14) throw new Error('Expected a two-week iteration field');
  const existing = normalize(config);
  if (!existing.length) throw new Error('Create the first sprint manually before enabling this job');
  const ids = new Set();
  let end = -Infinity;
  let number = -1;
  for (const item of existing) {
    if (!item.id || ids.has(item.id)) throw new Error('Missing or duplicate existing iteration ID');
    ids.add(item.id);
    const start = date(item.startDate);
    if (!Number.isInteger(item.duration) || item.duration < 1 || start < end) throw new Error('Invalid or overlapping existing iterations');
    end = start + item.duration * DAY;
    const match = /^Sprint (\d+)(?:\b|$)/.exec(item.title);
    if (!match) throw new Error('Expected existing titles to begin with Sprint <number>');
    number = Math.max(number, Number(match[1]));
  }
  const additions = [];
  let future = existing.filter(item => date(item.startDate) > now).length;
  while (future < 2) {
    if (additions.length >= 260) throw new Error('Too many missing iterations; manual review required');
    const item = { title: `Sprint ${++number}`, startDate: iso(end), duration: 14 };
    additions.push(item);
    if (end > now) future++;
    end += 14 * DAY;
  }
  return { existing, additions, input: { duration: config.duration, startDate: existing[0].startDate, iterations: [...existing, ...additions] } };
}

export function lisbonDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export async function maintainSprints({ graphql, owner, projectNumber, fieldName = 'Sprint', today = lisbonDate(), apply = false, log = console.log }) {
  const read = async () => {
    const data = await graphql(`query($owner:String!,$number:Int!){organization(login:$owner){projectV2(number:$number){fields(first:100){pageInfo{hasNextPage} nodes{... on ProjectV2IterationField{id name configuration{${configuration}}}}}}}}`, { owner, number: projectNumber });
    const project = data.organization?.projectV2;
    if (!project || project.fields.pageInfo.hasNextPage) throw new Error('Project inaccessible or field pagination requires manual review');
    const matches = project.fields.nodes.filter(field => field?.name === fieldName);
    if (matches.length !== 1) throw new Error('Expected exactly one matching iteration field');
    return matches[0];
  };
  const field = await read();
  const plan = planSprints(field.configuration, today);
  log(`${apply ? 'Apply' : 'Dry run'}: ${plan.existing.length} preserved; ${plan.additions.length} to add.`);
  // Counts only: the hosting repository can be public while the project is private.
  if (!apply || !plan.additions.length) return plan;
  const fresh = await read();
  if (fresh.id !== field.id || fingerprint(fresh.configuration) !== fingerprint(field.configuration)) throw new Error('Configuration changed during planning; rerun');
  await graphql('mutation($input:UpdateProjectV2FieldInput!){updateProjectV2Field(input:$input){clientMutationId}}', {
    input: { fieldId: field.id, iterationConfiguration: plan.input },
  });
  const saved = await read();
  const actual = normalize(saved.configuration);
  if (saved.id !== field.id || saved.configuration.duration !== field.configuration.duration || saved.configuration.startDay !== field.configuration.startDay || actual.length !== plan.input.iterations.length) throw new Error('Post-write verification failed; inspect project before retrying');
  for (const expected of plan.input.iterations) {
    const found = actual.find(item => expected.id ? item.id === expected.id : item.startDate === expected.startDate);
    if (!found || found.title !== expected.title || found.startDate !== expected.startDate || found.duration !== expected.duration) throw new Error('Post-write verification failed; inspect project before retrying');
  }
  log('Verified: existing IDs and dates preserved, additions present.');
  return plan;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--apply', '--dry-run'].includes(arg)) || (args.includes('--apply') && args.includes('--dry-run'))) throw new Error('Use --dry-run or --apply');
  const token = process.env.PROJECTS_TOKEN;
  const owner = process.env.PROJECT_OWNER;
  const projectNumber = Number(process.env.PROJECT_NUMBER);
  if (!token?.trim()) throw new Error('PROJECTS_TOKEN is missing. Add this Actions secret in repository Settings > Secrets and variables > Actions, then run a manual dry run. See docs/sprint-automation.md.');
  if (!owner?.trim()) throw new Error('PROJECT_OWNER is missing. Set the organization login; the workflow normally uses the repository owner.');
  if (!Number.isSafeInteger(projectNumber) || projectNumber < 1) throw new Error('PROJECT_NUMBER must be a positive integer. Check the SPRINT_PROJECT_NUMBER Actions variable (default: 1).');
  const graphql = async (query, variables) => {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub request failed (${response.status}); check credential permissions and project access`);
    const payload = await response.json();
    if (payload.errors?.length || !payload.data) throw new Error('GitHub GraphQL request failed; check the current schema and credential permissions');
    return payload.data;
  };
  await maintainSprints({ graphql, owner, projectNumber, fieldName: process.env.PROJECT_FIELD || 'Sprint', apply: args.includes('--apply') });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
