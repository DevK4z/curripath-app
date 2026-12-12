import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Compass,
  GitBranch,
  LogIn,
  LogOut,
  Network,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { UserInfo } from './client';
import { ThemeToggle } from '../components/ThemeToggle';

export type ActiveTab = 'curriculum' | 'planner' | 'career' | 'impact';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  backendOnline: boolean;
  inBrowser: boolean;
  user: UserInfo | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  onBackToCodeLens?: () => void;
}

const TABS: Array<{ id: ActiveTab; label: string; icon: typeof Network }> = [
  { id: 'curriculum', label: 'CTĐT & Hasse', icon: Network },
  { id: 'planner', label: 'Lập lộ trình', icon: CalendarClock },
  { id: 'career', label: 'Gợi ý nghề nghiệp', icon: Compass },
  { id: 'impact', label: 'Phân tích trượt môn', icon: AlertTriangle },
];

export function Header({
  activeTab,
  onSelectTab,
  theme,
  toggleTheme,
  backendOnline,
  inBrowser,
  user,
  onOpenAuth,
  onLogout,
  onBackToCodeLens,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        {onBackToCodeLens && (
          <button
            type="button"
            onClick={onBackToCodeLens}
            className="nav-link border border-[var(--border)] mr-1"
            title="Quay lại trình soạn thảo & trực quan C++ CodeLens"
          >
            <ArrowLeft size={15} />
            <span>CodeLens</span>
          </button>
        )}
        <div className="brand-mark" aria-hidden="true">
          <GitBranch size={18} strokeWidth={2.4} />
        </div>
        <div className="min-w-0">
          <h1>CurriPath</h1>
          <p>Lập lộ trình học tập tối ưu theo quan hệ tiên quyết</p>
        </div>
      </div>

      <nav className="header-nav" aria-label="Điều hướng chính">
        {TABS.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`nav-link ${isActive ? 'nav-cta' : ''}`}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="header-tools">
        <div
          className={`backend-status ${backendOnline ? 'is-online' : ''}`}
          title={!backendOnline ? 'Chưa mở được CurriPath' : inBrowser ? 'Thuật toán chạy ngay trong trình duyệt; dữ liệu chỉ lưu trên máy này' : 'Đang dùng máy chủ CurriPath'}
        >
          <span className="backend-dot" />
          {!backendOnline && <span className="header-status">Ngoại tuyến</span>}
        </div>

        {user ? (
          <div className="flex items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-medium"
              title={`Vai trò: ${user.role === 'staff' ? 'Cán bộ đào tạo' : 'Sinh viên'}`}
            >
              {user.role === 'staff' ? (
                <ShieldCheck size={14} className="text-[var(--accent)]" />
              ) : (
                <User size={14} className="text-emerald-400" />
              )}
              <span>{user.username}</span>
              <span className="opacity-65 text-[10px] uppercase">
                {user.role === 'staff' ? 'CBĐT' : 'SV'}
              </span>
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="icon-button border border-[var(--border)]"
              title="Đăng xuất"
              aria-label="Đăng xuất"
            >
              <LogOut size={15} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="nav-link border border-[var(--border)]"
          >
            <LogIn size={14} />
            <span>Đăng nhập</span>
          </button>
        )}

        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
      </div>
    </header>
  );
}
