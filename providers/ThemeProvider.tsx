'use client';

import { createContext, useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

export type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
});

const STORAGE_KEY = 'singalong.theme';

/**
 * ThemeProvider — controls the `dark` class on <html>.
 *
 * Default: light (navy/gold site palette); an explicit 'dark' choice is kept.
 * Meeting-room and whiteboard routes always render dark, whatever the choice —
 * the light layer's global text overrides would break the video UI.
 * Persists user choice to localStorage; the inline script in app/layout.tsx
 * applies the same rules before first paint.
 */
const FORCE_DARK_ROUTE = /^\/(meeting\/|whiteboard-embed)/;

export const ThemeProvider = ({ children }: { children: React.ReactNode }) => {
  const [theme, setThemeState] = useState<Theme>('light');
  const pathname = usePathname();
  const effective: Theme = FORCE_DARK_ROUTE.test(pathname || '') ? 'dark' : theme;

  // Read stored preference on mount.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') {
        setThemeState(saved);
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Apply class to <html> whenever the effective theme changes.
  useEffect(() => {
    const root = document.documentElement;
    if (effective === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
    root.style.colorScheme = effective;
  }, [effective]);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    try { window.localStorage.setItem(STORAGE_KEY, t); } catch { /* ignore */ }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};
