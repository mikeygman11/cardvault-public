/** Shared SWR fetcher + mutation helper. Errors carry the API's `error` message. */

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function parse(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data && typeof data.error === 'string' && data.error) || `Request failed (${res.status})`, res.status);
  return data;
}

export const fetcher = (url: string) => fetch(url).then(parse);

export function api<T = unknown>(url: string, method: 'POST' | 'PATCH' | 'DELETE' = 'POST', body?: unknown): Promise<T> {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(parse);
}

export function upload<T = unknown>(url: string, form: FormData): Promise<T> {
  return fetch(url, { method: 'POST', body: form }).then(parse);
}
