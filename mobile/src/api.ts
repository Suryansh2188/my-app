import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';

const web = Platform.OS === 'web';
// The Android emulator reaches the host computer on 10.0.2.2.
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000');

let token: string | null = null;
let onSignedOut: () => void = () => {};
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

export async function loadToken() {
  try {
    token = web ? globalThis.localStorage?.getItem('token') ?? null : await SecureStore.getItemAsync('token');
  } catch {
    token = null;
  }
  return token;
}

export async function saveToken(value: string | null) {
  token = value;
  try {
    if (web) value ? localStorage.setItem('token', value) : localStorage.removeItem('token');
    else value ? await SecureStore.setItemAsync('token', value) : await SecureStore.deleteItemAsync('token');
  } catch {
    // Storage unavailable: stay signed in for this session only.
  }
}

const authHeader = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

async function send(path: string, init: RequestInit) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, init);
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
    headers: { ...authHeader(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

/** Let the user choose a file and upload it. Returns null if they cancel. */
export async function pickAndUpload(path: string, types: string[]) {
  const picked = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const asset = picked.assets[0];
  const form = new FormData();
  form.append('file', (web ? asset.file! : new File(asset.uri)) as any);
  const res = await send(path, { method: 'POST', headers: authHeader(), body: form });
  return res.json();
}

/** Download a protected file, then save (web) or share (phone) it. */
export async function download(path: string, filename: string) {
  if (web) {
    const blob = await (await send(path, { headers: authHeader() })).blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const file = await File.downloadFileAsync(`${API_URL}/api${path}`, new File(Paths.cache, filename), { headers: authHeader(), idempotent: true });
  await Sharing.shareAsync(file.uri);
}

/** A URI an <Image> can show for a protected picture. */
export async function imageSource(path: string): Promise<string> {
  if (web) return URL.createObjectURL(await (await send(path, { headers: authHeader() })).blob());
  const name = path.replace(/\W+/g, '-');
  return (await File.downloadFileAsync(`${API_URL}/api${path}`, new File(Paths.cache, name), { headers: authHeader(), idempotent: true })).uri;
}
