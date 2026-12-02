// Per-browser UI preferences (theme, sidebar state, last demo role). These are not business data,
// so they never go to the backend, but they live in the services layer so every storage access in
// the app is in one place.

import type { Role } from '../types';

export type ThemePreference = 'light' | 'dark';

const THEME_KEY = 'leavedesk:theme';
const SIDEBAR_KEY = 'leavedesk:sidebar-collapsed';
const LAST_ROLE_KEY = 'leavedesk:last-role';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the preference lasts for this page view only.
  }
}

export const preferences = {
  theme(): ThemePreference | null {
    const value = read(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  },
  setTheme(theme: ThemePreference): void {
    write(THEME_KEY, theme);
  },
  sidebarCollapsed(): boolean {
    return read(SIDEBAR_KEY) === '1';
  },
  setSidebarCollapsed(collapsed: boolean): void {
    write(SIDEBAR_KEY, collapsed ? '1' : '0');
  },
  lastRole(): Role | null {
    const value = read(LAST_ROLE_KEY);
    return value === 'employee' || value === 'manager' || value === 'hr' ? value : null;
  },
  setLastRole(role: Role): void {
    write(LAST_ROLE_KEY, role);
  },
};
