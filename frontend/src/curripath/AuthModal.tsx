import { useState, type FormEvent } from 'react';
import { ShieldCheck, User, X } from 'lucide-react';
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function submit(u: string, p: string, targetMode: 'login' | 'register' = mode) {
    setLoading(true);
    setError(null);
    try {
      const resp =
        targetMode === 'login' ? await apiClient.login(u, p) : await apiClient.register(u, p);
      onAuthenticated(resp);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Đăng nhập tài khoản CurriPath"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold">
              {mode === 'login' ? 'Đăng nhập CurriPath' : 'Đăng ký tài khoản Sinh viên'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Lưu bảng điểm cá nhân, lộ trình học tập hoặc quản trị danh mục CTĐT.
            </p>
          </div>
          <button type="button" onClick={onClose} className="icon-button" aria-label="Đóng">
            <X size={17} />
          </button>
        </div>

        <div className="mode-switch mb-4 w-full grid grid-cols-2">
          <button
            type="button"
            aria-pressed={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className="justify-center"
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
            className="justify-center"
          >
            Đăng ký (SV)
          </button>
        </div>

        {inBrowser && (
          <p className="notice-amber rounded-lg px-3 py-2 mb-3 text-xs">
            Tài khoản và lộ trình chỉ lưu trong trình duyệt này, không đồng bộ sang máy khác. Đừng dùng mật khẩu thật của bạn.
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span>Tên đăng nhập</span>
            <input
              type="text"
              required
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="vd: student hoặc staff"
              className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span>Mật khẩu</span>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Tối thiểu 6 ký tự"
              className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 text-sm"
            />
          </label>

          {error && (
            <p className="text-xs rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-400">
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} className="run-button w-full mt-1">
            {loading ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
          </button>
        </form>

        <div className="mt-4 pt-3 border-t border-[var(--border)]">
          <p className="text-[11px] text-[var(--text-secondary)] mb-2">
            Đăng nhập nhanh tài khoản mẫu (RBAC):
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void submit('student', 'student123', 'login')}
              className="viz-tool justify-center py-2"
            >
              <User size={14} className="text-emerald-400" />
              <span>Sinh viên (student)</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void submit('staff', 'staff123', 'login')}
              className="viz-tool justify-center py-2"
            >
              <ShieldCheck size={14} className="text-[var(--accent)]" />
              <span>Cán bộ ĐT (staff)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
