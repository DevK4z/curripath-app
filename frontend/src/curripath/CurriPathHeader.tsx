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
  forcedCount?: number;
  hasSchedule?: boolean;
  scheduleStale?: boolean;
}

const TABS: Array<{ id: ActiveTab; label: string; shortLabel: string; icon: typeof Network }> = [
  { id: 'curriculum', label: 'CTĐT & Hasse', shortLabel: 'CTĐT', icon: Network },
  { id: 'planner', label: 'Lập lộ trình', shortLabel: 'Lộ trình', icon: CalendarClock },
  { id: 'career', label: 'Gợi ý nghề nghiệp', shortLabel: 'Nghề nghiệp', icon: Compass },
  { id: 'impact', label: 'Phân tích trượt môn', shortLabel: 'Trượt môn', icon: AlertTriangle },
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
  forcedCount = 0,
  hasSchedule = false,
  scheduleStale = false,
}: HeaderProps) {
  const statusKind = !backendOnline ? 'offline' : inBrowser ? 'local' : 'server';
  const statusText =
    statusKind === 'offline' ? 'Ngoại tuyến' : statusKind === 'local' ? 'Chạy cục bộ' : 'Trực tuyến';
  const statusTitle =
    statusKind === 'offline'
      ? 'Chưa kết nối được CurriPath'
      : statusKind === 'local'
        ? 'Thuật toán chạy ngay trong trình duyệt; dữ liệu được lưu trên máy này'
        : 'Đang kết nối máy chủ CurriPath';

  return (
    <header className="cp-header">
      <div className="flex items-center gap-2.5 min-w-0">
        {onBackToCodeLens && (
          <button
            type="button"
            onClick={onBackToCodeLens}
            className="cp-btn-secondary h-8 px-2.5 gap-1.5 text-[12px]"
            title="Quay lại trình soạn thảo & trực quan C++ CodeLens"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">CodeLens</span>
          </button>
        )}
        {onBackToCodeLens && (
          <span className="h-5 w-px bg-[var(--border)] shrink-0 hidden sm:block" aria-hidden="true" />
        )}
        <div className="cp-brand-mark" aria-hidden="true">
          <GitBranch size={17} strokeWidth={2.4} />
        </div>
        <div className="min-w-0">
          <h1 className="text-[15.5px] font-bold leading-tight tracking-tight text-[var(--text-primary)] truncate">
            CurriPath
          </h1>
          <p className="cp-header-sub text-[11px] text-[var(--text-secondary)] leading-tight truncate">
            Lập lộ trình học tập tối ưu
          </p>
        </div>
      </div>

      <nav className="cp-header-nav flex justify-center min-w-0" aria-label="Điều hướng chính">
        <div className="cp-tabs">
          {TABS.map(({ id, label, shortLabel, icon: Icon }) => {
            const isActive = activeTab === id;
            const showForced = id === 'planner' && forcedCount > 0;
            const showStaleDot = id === 'planner' && scheduleStale && !showForced;
            const showReadyDot = id === 'impact' && hasSchedule;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                className="cp-tab"
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon size={14} strokeWidth={isActive ? 2.3 : 1.9} />
                <span className="hidden sm:inline">{label}</span>
                <span className="sm:hidden">{shortLabel}</span>
                {showForced && (
                  <span className="cp-tab-badge" title={`${forcedCount} môn được chọn từ Gợi ý nghề nghiệp`}>
                    {forcedCount}
                  </span>
                )}
                {showStaleDot && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-500"
                    title="Lộ trình cần được xếp lại sau khi thay đổi bảng điểm hoặc ràng buộc"
                  />
                )}
                {showReadyDot && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500"
                    title="Đã có lộ trình gốc để phân tích"
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <div className="flex items-center gap-2 shrink-0">
        <div className="cp-status-pill" title={statusTitle}>
          <span
            className={`cp-status-dot ${
              statusKind === 'server'
                ? 'is-server'
                : statusKind === 'local'
                  ? 'is-local'
                  : 'is-offline'
            }`}
          />
          <span className="cp-status-label">{statusText}</span>
        </div>

        {user ? (
          <div className="flex items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-medium text-[var(--text-primary)]"
              title={`Vai trò: ${user.role === 'staff' ? 'Cán bộ đào tạo' : 'Sinh viên'}`}
            >
              {user.role === 'staff' ? (
                <ShieldCheck size={14} className="text-[var(--accent)]" />
              ) : (
                <User size={14} className="text-emerald-600 dark:text-emerald-400" />
              )}
              <span className="max-w-[96px] truncate">{user.username}</span>
              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[var(--text-secondary)]">
                {user.role === 'staff' ? 'CBĐT' : 'SV'}
              </span>
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="cp-btn-secondary w-8 h-8 p-0"
              title="Đăng xuất"
              aria-label="Đăng xuất"
            >
              <LogOut size={14} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="cp-btn-secondary h-8"
          >
            <LogIn size={14} />
            <span className="hidden sm:inline">Đăng nhập</span>
          </button>
        )}

        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
      </div>
    </header>
  );
}
