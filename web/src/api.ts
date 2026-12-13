export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

let token: string | null = (() => { try { return localStorage.getItem('token'); } catch { return null; } })();
let onSignedOut = () => {};
export const hasToken = () => !!token;
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

export function saveToken(value: string | null) {
  token = value;
  try {
    value ? localStorage.setItem('token', value) : localStorage.removeItem('token');
  } catch { /* storage blocked: stay signed in until the tab closes */ }
}

async function send(path: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  } catch {
    throw new Error(`Cannot reach the server at ${API_URL}`);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && token) onSignedOut();
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res;
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await send(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

/** Open the file chooser and upload the chosen file. Resolves to null if cancelled. */
export function pickAndUpload<T = any>(path: string, accept: string): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const form = new FormData();
      form.append('file', file);
      try { resolve(await (await send(path, { method: 'POST', body: form })).json()); } catch (e) { reject(e); }
    };
    input.click();
  });
}

export const fileUrl = async (path: string) => URL.createObjectURL(await (await send(path)).blob());

export async function download(path: string, filename: string) {
  const url = await fileUrl(path);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
