import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { Note } from '../components/Note';
import { apiClient, formatApiError, type TokenResponse } from './client';
import { RUN_PLACE } from './runtime';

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
      className="scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="dialog">
        <div className="flex items-start justify-between gap-3">
          <h2 id="auth-title" className="headline">{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h2>
          <button type="button" onClick={onClose} disabled={loading} className="icon-btn" aria-label="Đóng">
            <X size={18} />
          </button>
        </div>
        <p className="muted mt-1 mb-5">
          Để lưu nhiều lộ trình và mở lại sau.{' '}
          {mode === 'login' ? 'Chưa có tài khoản?' : 'Đã có tài khoản?'}{' '}
          <button
            type="button"
            className="link text-[length:inherit]"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? 'Đăng ký' : 'Quay lại đăng nhập'}
          </button>
        </p>

        {inBrowser && (
          <div className="mb-4">
            <Note kind="warn">
              Tài khoản và lộ trình chỉ lưu trong {RUN_PLACE} này. Đừng dùng mật khẩu thật của bạn.
            </Note>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 font-medium">
            Tên đăng nhập
            <input
              type="text"
              required
              autoFocus
              autoComplete="username"
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="field h-10"
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="auth-password" className="font-medium">Mật khẩu</label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="field h-10 w-full pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="icon-btn absolute right-1.5 top-[5px]"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          {error && <Note kind="error">{error}</Note>}

          <button type="submit" disabled={loading} className="btn btn-main h-10">
            {loading ? 'Đang xử lý…' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
          </button>
        </form>

        <div className="section mt-6 pt-4">
          <p className="muted small mb-2">Dùng thử bằng tài khoản mẫu, không cần mật khẩu:</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={loading} onClick={() => void submit('student', 'student123', 'login')} className="btn">
              Sinh viên
            </button>
            <button type="button" disabled={loading} onClick={() => void submit('staff', 'staff123', 'login')} className="btn">
              Cán bộ đào tạo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
