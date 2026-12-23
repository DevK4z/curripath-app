import { Moon, Sun } from 'lucide-react';

interface ThemeToggleProps {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
}

export function ThemeToggle({ theme, toggleTheme }: ThemeToggleProps) {
  const label = theme === 'dark' ? 'Chế độ sáng' : 'Chế độ tối';
  return (
    <button type="button" onClick={toggleTheme} className="band-btn" title={label} aria-label={label}>
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
