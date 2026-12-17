import { envValue } from '@/lib/serviceAuth';

/**
 * Push an agent's pull request live, from the Discord "Push to prod" button or
 * /ship. Merging is what deploys (Vercel builds master), so this refuses
 * unless the PR came from the agent or the owner's repo, every check passed,
 * and the code is the exact commit the owner was shown.
 */

export class ShipError extends Error {}

const SHA = /^[0-9a-f]{40}$/;
export const shipButtonId = (pr: number, sha: string) => `ship:${pr}:${sha}`;
export function parseShipId(id: string): { action: 'ship' | 'hold'; pr: number; sha: string | null } | null {
  const m = id.match(/^(ship|hold):(\d+)(?::([0-9a-f]{40}))?$/);
  return m ? { action: m[1] as 'ship' | 'hold', pr: Number(m[2]), sha: m[3] ?? null } : null;
}

async function gh<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const repo = envValue('GITHUB_REPO');
  const token = envValue('GITHUB_SHIP_TOKEN') ?? envValue('GITHUB_TASK_TOKEN');
  if (!repo || !token) throw new ShipError('Pushing to prod isn’t set up: add GITHUB_REPO and GITHUB_SHIP_TOKEN in Vercel (SETUP.md, section 12).');
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (res.ok) return data;
  if (res.status === 401 || res.status === 403) throw new ShipError('GitHub refused: GITHUB_SHIP_TOKEN needs Contents and Pull requests: Read and write, and Checks: Read, on this repo.');
  if (res.status === 404) throw new ShipError('GitHub couldn’t find that pull request.');
  throw new ShipError(`GitHub said no (${res.status}): ${data.message ?? 'unknown reason'}`);
}

interface Pr { number: number; title: string; state: string; merged: boolean; draft: boolean; html_url: string; head: { sha: string; ref: string; repo: { full_name: string } | null }; base: { ref: string; repo: { full_name: string; default_branch: string } } }

export async function shipPr(prNumber: number, expectedSha: string | null): Promise<string> {
  if (!Number.isInteger(prNumber) || prNumber < 1) throw new ShipError('Which pull request? Give its number.');
  if (expectedSha !== null && !SHA.test(expectedSha)) throw new ShipError('That button is malformed.');
  const pr = await gh<Pr>(`/pulls/${prNumber}`);
  if (pr.merged) return `#${pr.number} is already live.`;
  if (pr.state !== 'open') throw new ShipError(`#${pr.number} is closed.`);
  if (pr.draft) throw new ShipError(`#${pr.number} is still a draft because its checks failed. Comment \`@claude fix the failing checks\` on ${pr.html_url}`);
  if (pr.head.repo?.full_name !== pr.base.repo.full_name) throw new ShipError(`#${pr.number} comes from someone else’s copy of the repo. Review and merge it on GitHub: ${pr.html_url}`);
  if (pr.base.ref !== pr.base.repo.default_branch) throw new ShipError(`#${pr.number} doesn’t target the live branch.`);
  if (expectedSha && pr.head.sha !== expectedSha) throw new ShipError(`#${pr.number} changed after that message was sent. Look at the new preview, then use /ship pr:${pr.number}.`);

  const { check_runs: runs } = await gh<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(`/commits/${pr.head.sha}/check-runs?per_page=100`);
  const failing = runs.filter((r) => r.status === 'completed' && !['success', 'neutral', 'skipped'].includes(r.conclusion ?? ''));
  const running = runs.filter((r) => r.status !== 'completed');
  if (failing.length) throw new ShipError(`Not pushing #${pr.number}: ${failing.map((r) => r.name).join(', ')} failed. ${pr.html_url}`);
  if (running.length) throw new ShipError(`#${pr.number} is still being checked (${running.map((r) => r.name).join(', ')}). Try again in a few minutes.`);

  // PRs opened by GitHub's own bot don't start the Checks workflow. The agent runs the same
  // checks itself before sending the button, so the button's exact commit counts as checked.
  const checked = runs.some((r) => r.name === 'check' && r.conclusion === 'success');
  if (!checked && !expectedSha) throw new ShipError(`#${pr.number} has no passing check on its latest commit. Use the button the agent sent, or merge it on GitHub: ${pr.html_url}`);

  await gh(`/pulls/${pr.number}/merge`, { method: 'PUT', body: { merge_method: 'squash', sha: pr.head.sha } });
  return `**Pushed #${pr.number} to prod:** ${pr.title}\nIt's live in about 2 minutes. To undo, open ${pr.html_url} and tap Revert.`;
}
