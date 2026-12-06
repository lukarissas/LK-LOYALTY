import React, { useSyncExternalStore } from 'react';
import './ecosystem-theme.css';

const key = 'lk-display-mode';
const modes = { system: 'Sistema', light: 'Claro', dark: 'Oscuro' };
const scheme = window.matchMedia('(prefers-color-scheme: dark)');
const shared = /(^|\.)lukaris\.one$/i.test(location.hostname) && location.protocol === 'https:';
const listeners = new Set();
const valid = value => Object.hasOwn(modes, value);
const cookieMode = () => document.cookie.match(/(?:^|; )lk-display-mode=(system|dark|light)(?:;|$)/)?.[1];
function storedMode() {
  try {
    const value = (shared && cookieMode()) || localStorage.getItem(key);
    return valid(value) ? value : null;
  } catch { return null; }
}

let mode = storedMode() ?? 'system';
export function resolvedMode(value = mode) {
  return value === 'system' ? (scheme.matches ? 'dark' : 'light') : value;
}

function applyMode() {
  const resolved = resolvedMode();
  document.documentElement.dataset.lkTheme = resolved;
  document.body.dataset.lkAppearance = resolved;
  document.body.classList.toggle('dark-mode', resolved === 'dark');
  for (const listener of listeners) listener();
}

function refresh() {
  mode = storedMode() ?? mode;
  applyMode();
}

export function setDisplayMode(value) {
  if (!valid(value)) return;
  mode = value;
  try { localStorage.setItem(key, value); } catch { /* The current page can still apply the mode. */ }
  if (shared) document.cookie = key + '=' + value + '; Domain=lukaris.one; Path=/; Max-Age=31536000; SameSite=Lax; Secure';
  applyMode();
}

applyMode();
scheme.addEventListener('change', applyMode);
window.addEventListener('storage', event => { if (event.key === key || event.key === null) refresh(); });
window.addEventListener('pageshow', refresh);
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
if (shared) window.cookieStore?.addEventListener('change', refresh);

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDisplayMode() {
  return useSyncExternalStore(subscribe, () => mode);
}

export function useResolvedMode() {
  return useSyncExternalStore(subscribe, resolvedMode);
}

export default function ThemeSelector() {
  const value = useDisplayMode();
  return <label className="lk-theme-selector">
    <span>Tema</span>
    <select value={value} onChange={event => setDisplayMode(event.target.value)}>
      {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
  </label>;
}
