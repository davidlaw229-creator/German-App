/**
 * Device settings in localStorage. The API key is kept under its own entry, is never put in
 * IndexedDB (so it can never end up in a backup), and is only ever sent to Google.
 */
import { DEFAULT_SILENCE_MS } from '../config';

const KEY_ENTRY = 'gt.apiKey';
const SETTINGS_ENTRY = 'gt.settings';

export interface Settings {
  silenceMs: number;
  micDeviceId: string; // '' = browser default
  voiceName: string; // '' = model default
}

const DEFAULTS: Settings = { silenceMs: DEFAULT_SILENCE_MS, micDeviceId: '', voiceName: '' };

export function getApiKey(): string {
  return localStorage.getItem(KEY_ENTRY) ?? '';
}
export function setApiKey(k: string): void {
  localStorage.setItem(KEY_ENTRY, k.trim());
}
export function deleteApiKey(): void {
  localStorage.removeItem(KEY_ENTRY);
}

export function getSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_ENTRY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_ENTRY, JSON.stringify(s));
}
