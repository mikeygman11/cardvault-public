import { envValue } from '@/lib/serviceAuth';

/**
 * Hand work to the background agent by opening a GitHub issue:
 * - kind "task" → label "agent", starts .github/workflows/agent.yml (code change → PR).
 * - kind "question" → label "question", starts .github/workflows/ask.yml (read-only answer). Needs GITHUB_REPO
 * ("owner/repo") and GITHUB_TASK_TOKEN (a fine-grained token with
 * Issues: read & write on that repo only).
 */
export class AgentTaskError extends Error {}

export async function createAgentTask(task: { title: string; details?: string; requestedBy?: string; kind?: 'task' | 'question' }) {
  const kind = task.kind ?? 'task';
  const repo = envValue('GITHUB_REPO');
  const token = envValue('GITHUB_TASK_TOKEN');
  if (!repo || !token) throw new AgentTaskError('The background agent isn’t set up: add GITHUB_REPO and GITHUB_TASK_TOKEN in Vercel (SETUP.md, section 9).');

  const title = task.title.trim().slice(0, 200);
  if (!title) throw new AgentTaskError(kind === 'question' ? 'Ask a question.' : 'Describe the task.');
  const body = [
    task.details?.trim() || task.title.trim(),
    '',
    `_${kind === 'question' ? 'Asked' : 'Requested'}${task.requestedBy ? ` by ${task.requestedBy}` : ''} via Discord /${kind === 'question' ? 'ask' : 'task'}._`,
  ].join('\n');

  const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, body, labels: [kind === 'question' ? 'question' : 'agent'] }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    if (res.status === 401) throw new AgentTaskError('GitHub rejected GITHUB_TASK_TOKEN (expired or wrong).');
    if (res.status === 403 || res.status === 404) {
      throw new AgentTaskError(`GitHub refused (${res.status}): the token needs Issues: Read and write on ${repo}.`);
    }
    throw new AgentTaskError(`GitHub error ${res.status}: ${detail.slice(0, 200)}`);
  }
  const issue = (await res.json()) as { number: number; html_url: string };
  return { number: issue.number, url: issue.html_url };
}
