import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const plan = JSON.parse((await readFile(new URL('./repo-cleanup-plan.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== plan.repository || plan.repository !== 'nitithornct-ops/APP-IT-LIFE') throw new Error('Authorized repository CI required.');
if (!process.env.GITHUB_TOKEN) throw new Error('Temporary cleanup token is missing.');
const directory = resolve('cleanup-evidence');
await mkdir(directory, { recursive: true });
const manifest = { repository: plan.repository, master: plan.master, authorization: 'User requested removal of unused repository files or branches. Only fully merged, unprotected branches without active PRs or local worktrees are eligible.', candidates: plan.candidates, deleted: [], preserved: [], errors: [] };
const save = () => writeFile(resolve(directory, 'merged-branch-cleanup.json'), JSON.stringify(manifest, null, 2));
const git = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
async function api(path) {
  const response = await fetch(`https://api.github.com/repos/${plan.repository}/${path}`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Repository metadata check failed: HTTP ${response.status}.`);
  return response.json();
}
await save();
try {
  const master = await api('branches/master');
  if (master.commit.sha !== plan.master || git(['rev-parse','refs/remotes/origin/master']) !== plan.master) throw new Error('Master changed; recalculate the cleanup plan.');
  const prs = [];
  for (let page = 1; ; page++) {
    const rows = await api(`pulls?state=open&per_page=100&page=${page}`);
    prs.push(...rows);
    if (rows.length < 100) break;
    if (page === 20) throw new Error('Too many open PR pages to validate.');
  }
  const preserved = new Set([...plan.preservedBranches, process.env.GITHUB_REF_NAME, ...prs.filter(pr => pr.head.repo?.full_name === plan.repository).map(pr => pr.head.ref)]);
  if (new Set(plan.candidates.map(row => row.name)).size !== plan.candidates.length) throw new Error('Duplicate cleanup candidates.');
  // Validate the entire list before deleting a ref. Git ancestry preserves every commit in master.
  for (const candidate of plan.candidates) {
    if (preserved.has(candidate.name) || !/^[0-9a-f]{40}$/.test(candidate.sha)) throw new Error(`Protected cleanup candidate: ${candidate.name}`);
    const branch = await api(`branches/${encodeURIComponent(candidate.name)}`);
    if (branch.protected || branch.commit.sha !== candidate.sha) throw new Error(`Branch changed or protected: ${candidate.name}`);
    git(['merge-base','--is-ancestor',candidate.sha,plan.master]);
  }
  for (const candidate of plan.candidates) {
    // The server rejects deletion if the head changed after validation.
    git(['push',`--force-with-lease=refs/heads/${candidate.name}:${candidate.sha}`,'origin',`:refs/heads/${candidate.name}`]);
    manifest.deleted.push(candidate);
    await save();
    console.log(`Deleted fully merged branch: ${candidate.name} (${candidate.sha.slice(0,12)})`);
  }
  manifest.preserved = [...preserved].sort();
  console.log(`Removed ${manifest.deleted.length} fully merged unused branches.`);
} catch (error) {
  // Command stderr can include checkout's credential configuration; retain only a safe summary.
  manifest.errors.push(error.status !== undefined ? 'Git ancestry or lease deletion was rejected.' : error.message);
  console.error(manifest.errors.at(-1));
  process.exitCode = 1;
} finally { await save(); }
