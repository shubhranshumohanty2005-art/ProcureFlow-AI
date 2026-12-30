import React, { createContext, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
export type CorbelPalette = 'mono' | 'pastel' | 'ocean' | 'sage';

const VALID_PALETTES: readonly CorbelPalette[] = ['mono', 'pastel', 'ocean', 'sage'];

interface ThemeContextValue {
  theme: Theme;
  palette: CorbelPalette;
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
  setPalette: (p: CorbelPalette) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = localStorage.getItem('pf_theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [palette, setPaletteState] = useState<CorbelPalette>(() => {
    const saved = localStorage.getItem('pf_palette');
    if (saved && (VALID_PALETTES as readonly string[]).includes(saved)) {
      return saved as CorbelPalette;
    }
    return 'mono';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.theme = theme;
    localStorage.setItem('pf_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.palette = palette;
    localStorage.setItem('pf_palette', palette);
  }, [palette]);

  const setTheme = (t: Theme) => setThemeState(t);
  const setPalette = (p: CorbelPalette) => setPaletteState(p);
  const toggleTheme = () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <ThemeContext.Provider value={{ theme, palette, toggleTheme, setTheme, setPalette }}>
      {children}
    </ThemeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
