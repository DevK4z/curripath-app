import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, GitBranch, Info, ShieldCheck, User, X } from 'lucide-react';
import { apiClient, formatApiError, type TokenResponse } from './client';

interface AuthModalProps {
  open: boolean;
  inBrowser: boolean;
  onClose: () => void;
  onAuthenticated: (resp: TokenResponse) => void;
}

export function AuthModal({ open, inBrowser, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onClose]);

  if (!open) return null;

  async function submit(u: string, p: string, targetMode: 'login' | 'register' = mode) {
    setLoading(true);
    setError(null);
    try {
      const resp =
        targetMode === 'login' ? await apiClient.login(u, p) : await apiClient.register(u, p);
      onAuthenticated(resp);
      setPassword('');
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(username.trim(), password);
  }

  return (
    <div
      className="cp-fade-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cp-auth-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="cp-scale-in w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-start gap-3">
            <div className="cp-brand-mark mt-0.5" aria-hidden="true">
              <GitBranch size={17} strokeWidth={2.4} />
            </div>
            <div>
              <h2 id="cp-auth-title" className="text-base font-bold text-[var(--text-primary)]">
                {mode === 'login' ? 'Đăng nhập CurriPath' : 'Tạo tài khoản Sinh viên'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                Lưu bảng điểm, lộ trình học tập cá nhân hoặc quản lý danh mục CTĐT.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="cp-btn-secondary w-8 h-8 p-0 shrink-0"
            aria-label="Đóng"
          >
            <X size={15} />
          </button>
        </div>

        <div className="cp-segment mb-4 w-full grid grid-cols-2">
          <button
            type="button"
            aria-pressed={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            aria-pressed={mode === 'register'}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            Đăng ký (Sinh viên)
          </button>
        </div>

        {inBrowser && (
          <div className="notice-amber rounded-xl px-3 py-2.5 mb-4 text-xs flex items-start gap-2 leading-relaxed">
            <Info size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Đang chạy cục bộ: tài khoản và lộ trình chỉ lưu trong trình duyệt này. Vui lòng không dùng mật khẩu thật.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <span>Tên đăng nhập</span>
            <input
              type="text"
              required
              autoFocus
              autoComplete="username"
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="vd: student hoặc staff"
              className="cp-input h-10 text-sm px-3"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <span>Mật khẩu</span>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="cp-input h-10 text-sm pl-3 pr-10 w-full"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>

          {error && (
            <p className="text-xs rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} className="cp-btn-primary w-full h-10 text-sm mt-1">
            {loading ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-[var(--border)]">
          <p className="text-[11px] text-[var(--text-secondary)] mb-2.5 text-center">
            Hoặc dùng thử nhanh với tài khoản mẫu
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void submit('student', 'student123', 'login')}
              className="cp-btn-secondary h-9 justify-center gap-2"
            >
              <User size={14} className="text-emerald-600 dark:text-emerald-400" />
              <span>Sinh viên</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void submit('staff', 'staff123', 'login')}
              className="cp-btn-secondary h-9 justify-center gap-2"
            >
              <ShieldCheck size={14} className="text-[var(--accent)]" />
              <span>Cán bộ đào tạo</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
