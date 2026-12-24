import { ArrowLeft, LogIn, LogOut } from 'lucide-react';
import type { CurriculumDetail, CurriculumSummary, UserInfo } from './client';
import { RUN_PLACE } from './runtime';
import { ThemeToggle } from '../components/ThemeToggle';

export type ActiveTab = 'curriculum' | 'planner' | 'career' | 'impact';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  curricula: CurriculumSummary[];
  activeCurriculum: CurriculumDetail | null;
  onSelectCurriculum: (id: string) => void;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  inBrowser: boolean;
  user: UserInfo | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  onBackToCodeLens?: () => void;
  forcedCount?: number;
}

const TABS: Array<{ id: ActiveTab; label: string; shortLabel: string }> = [
  { id: 'curriculum', label: 'CTĐT & Hasse', shortLabel: 'CTĐT' },
  { id: 'planner', label: 'Lập lộ trình', shortLabel: 'Lộ trình' },
  { id: 'career', label: 'Gợi ý nghề nghiệp', shortLabel: 'Nghề nghiệp' },
  { id: 'impact', label: 'Phân tích trượt môn', shortLabel: 'Trượt môn' },
];

/** Dấu hiệu là sơ đồ Hasse nhỏ nhất có hai môn cùng cần một môn: hình thoi bốn đỉnh. */
export function Logo() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 4 4.5 12 12 20l7.5-8z" />
      <g fill="currentColor" stroke="none">
        <circle cx="12" cy="4" r="3" />
        <circle cx="4.5" cy="12" r="3" />
        <circle cx="19.5" cy="12" r="3" />
        <circle cx="12" cy="20" r="3" />
      </g>
    </svg>
  );
}

export function Header({
  activeTab,
  onSelectTab,
  curricula,
  activeCurriculum,
  onSelectCurriculum,
  theme,
  toggleTheme,
  inBrowser,
  user,
  onOpenAuth,
  onLogout,
  onBackToCodeLens,
  forcedCount = 0,
}: HeaderProps) {
  const institutions = [...new Set(curricula.map((c) => c.institution))];

  return (
    <header className="band">
      <div className="band-lead">
        {onBackToCodeLens && (
          <button type="button" onClick={onBackToCodeLens} className="band-btn" title="Quay lại CodeLens">
            <ArrowLeft size={16} />
            <span className="label">CodeLens</span>
          </button>
        )}
        <h1 className="wordmark" aria-label="CurriPath">
          <Logo />
          <b>CurriPath</b>
        </h1>
        <select
          value={activeCurriculum?.id === 'custom' ? '' : (activeCurriculum?.id ?? '')}
          onChange={(e) => e.target.value && onSelectCurriculum(e.target.value)}
          className="band-select"
          aria-label="Chương trình đào tạo"
          title={activeCurriculum ? `${activeCurriculum.name}, ${activeCurriculum.institution}` : undefined}
        >
          {activeCurriculum?.id === 'custom' && <option value="">{activeCurriculum.name} (tệp của bạn)</option>}
          {!activeCurriculum && <option value="">Đang mở chương trình…</option>}
          {institutions.map((institution) => (
            <optgroup key={institution} label={institution}>
              {curricula
                .filter((c) => c.institution === institution)
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </optgroup>
          ))}
        </select>
      </div>

      <nav className="tabs" aria-label="Điều hướng chính">
        {TABS.map(({ id, label, shortLabel }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
          >
            <span className="hidden sm:inline">{label}</span>
            <span className="sm:hidden">{shortLabel}</span>
            {id === 'planner' && forcedCount > 0 && (
              <span className="count" title={`${forcedCount} môn được chọn từ Gợi ý nghề nghiệp`}>{forcedCount}</span>
            )}
          </button>
        ))}
      </nav>

      <div className="band-tools">
        {inBrowser && (
          <span className="band-note" title={`Thuật toán chạy ngay trong ${RUN_PLACE}; dữ liệu chỉ lưu trên máy này`}>
            Chỉ lưu trên máy này
          </span>
        )}
        {user ? (
          <>
            <span className="band-note">
              <span className="font-semibold text-[var(--band-ink)]">{user.username}</span>
              {user.role === 'staff' && ' (cán bộ)'}
            </span>
            <button type="button" onClick={onLogout} className="band-btn" title="Đăng xuất" aria-label="Đăng xuất">
              <LogOut size={16} />
            </button>
          </>
        ) : (
          <button type="button" onClick={onOpenAuth} className="band-btn" aria-label="Đăng nhập">
            <LogIn size={16} />
            <span className="label">Đăng nhập</span>
          </button>
        )}
        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
      </div>
    </header>
  );
}
