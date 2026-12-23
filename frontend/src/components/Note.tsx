import type { ReactNode } from 'react';
import { X } from 'lucide-react';

interface NoteProps {
  kind?: 'info' | 'warn' | 'error';
  /** Dải ngang hết chiều rộng trang, không bo góc. */
  bar?: boolean;
  children: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
}

export function Note({ kind = 'info', bar, children, action, onClose, closeLabel = 'Đóng thông báo' }: NoteProps) {
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`note note-${kind} ${bar ? 'note-bar shrink-0' : ''}`}>
      <span>{children}</span>
      {action}
      {onClose && (
        <button type="button" onClick={onClose} className="icon-btn" aria-label={closeLabel}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** Ô tích vuông. Trạng thái được đọc từ nút hoặc ô nhập bao quanh nó. */
export function Tick({ on, open }: { on: boolean; open?: boolean }) {
  return (
    <span className={`tick ${on ? 'is-on' : ''} ${open ? 'is-open' : ''}`} aria-hidden="true">
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4">
        <path d="M1.5 6.5 4.6 9.5 10.5 2.5" />
      </svg>
    </span>
  );
}

interface ToggleProps {
  pressed: boolean;
  onToggle: () => void;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
}

export function Toggle({ pressed, onToggle, disabled, title, children }: ToggleProps) {
  return (
    <button type="button" className="toggle" aria-pressed={pressed} onClick={onToggle} disabled={disabled} title={title}>
      <Tick on={pressed} />
      {children}
    </button>
  );
}
