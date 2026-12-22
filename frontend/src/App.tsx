import { useEffect, useState } from 'react';
import CurriPathWorkspace from './curripath/CurriPathWorkspace';

type ThemeMode = 'dark' | 'light';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('theme') === 'light' ? 'light' : 'dark';
    } catch { return 'dark'; }
  });

  useEffect(() => {
    document.documentElement.className = theme;
    try { localStorage.setItem('theme', theme); } catch { /* Storage may be blocked. */ }
  }, [theme]);

  return <CurriPathWorkspace theme={theme} toggleTheme={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))} />;
}
