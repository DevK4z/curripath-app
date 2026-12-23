import { useEffect, useState } from 'react';
import CurriPathWorkspace from './curripath/CurriPathWorkspace';

type ThemeMode = 'dark' | 'light';

export default function App() {
  // index.html đã chọn giao diện: lựa chọn đã lưu, hoặc theo hệ điều hành.
  const [theme, setTheme] = useState<ThemeMode>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );

  useEffect(() => {
    document.documentElement.className = theme;
    try { localStorage.setItem('theme', theme); } catch { /* Storage may be blocked. */ }
  }, [theme]);

  return <CurriPathWorkspace theme={theme} toggleTheme={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))} />;
}
