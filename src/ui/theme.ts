// Light / dark appearance, chosen per device. "auto" follows the phone's setting.
export type ThemePref = 'auto' | 'light' | 'dark';
const KEY = 'planeshare.theme';
export function getThemePref(): ThemePref { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; } }
export function isDark(): boolean {
  const p = getThemePref();
  return p === 'dark' || (p === 'auto' && typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
}
export function applyTheme(p: ThemePref = getThemePref()) {
  const el = document.documentElement;
  if (p === 'auto') delete el.dataset.theme; else el.dataset.theme = p;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isDark() ? '#141416' : '#FFFFFF');
}
export function setThemePref(p: ThemePref) {
  try { if (p === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, p); } catch { /* ignore */ }
  applyTheme(p);
  window.dispatchEvent(new CustomEvent('theme-change'));
}
if (typeof window !== 'undefined') {
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme()); } catch { /* old Safari */ }
}
