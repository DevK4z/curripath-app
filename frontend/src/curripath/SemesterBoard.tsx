import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { CourseItem, TermParity } from './client';
import { groupLabel } from './formatters';

type Mark = 'chosen' | 'failed' | 'retake' | 'moved' | 'new';

interface SemesterBoardProps {
  semesters: string[][];
  courses: Map<string, CourseItem>;
  /** Tổng tín chỉ từng kỳ. */
  loads: number[];
  /** Giới hạn tín chỉ mỗi kỳ, vẽ thành một đường kẻ đỏ; null khi không xét. */
  limit: number | null;
  startParity?: TermParity;
  /** Các kỳ từ đầu tới kỳ này đã học xong, không xếp lại. */
  keptThrough?: number;
  /** Bảng trống dùng làm khung chờ, không ghi "Kỳ trống". */
  blank?: boolean;
  mark?: (code: string) => Mark | undefined;
  /** Chữ thay cho số tín chỉ ở góc khối môn. */
  tag?: (code: string) => string | undefined;
  onPick?: (code: string) => void;
}

const vars = (values: Record<string, number>) => values as CSSProperties;

/** Đi theo quan hệ tiên quyết từ một môn, chỉ qua các môn có trên bảng. */
function reach(start: string, next: Map<string, string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [...(next.get(start) ?? [])];
  while (stack.length > 0) {
    const code = stack.pop()!;
    if (seen.has(code)) continue;
    seen.add(code);
    stack.push(...(next.get(code) ?? []));
  }
  return seen;
}

/** Mỗi cột là một học kỳ, mỗi khối môn cao đúng bằng số tín chỉ của nó. */
export function SemesterBoard({
  semesters,
  courses,
  loads,
  limit,
  startParity,
  keptThrough = 0,
  blank = false,
  mark,
  tag,
  onPick,
}: SemesterBoardProps) {
  const [traced, setTraced] = useState<string | null>(null);

  const { before, after } = useMemo(() => {
    const shown = new Set(semesters.flat());
    const before = new Map<string, string[]>();
    const after = new Map<string, string[]>();
    for (const code of shown) {
      const prereqs = (courses.get(code)?.prereqs ?? []).filter((p) => shown.has(p));
      before.set(code, prereqs);
      for (const p of prereqs) after.set(p, [...(after.get(p) ?? []), code]);
    }
    return { before, after };
  }, [semesters, courses]);

  const trace = useMemo(() => {
    if (!traced) return null;
    const pre = reach(traced, before);
    const post = reach(traced, after);
    return pre.size + post.size > 0 ? { pre, post } : null;
  }, [traced, before, after]);

  const rows = Math.max(...loads, limit === null ? 10 : limit + 1);
  const ticks = Array.from({ length: Math.floor(rows / 5) }, (_, i) => (i + 1) * 5);

  function slot(code: string) {
    const c = courses.get(code);
    const credits = c?.credits ?? 0;
    const flat = credits < 2;
    const state = mark?.(code);
    const note = tag?.(code);
    const className = [
      'slot',
      flat && 'is-flat',
      state ? `is-${state}` : c?.elective_group && 'is-elective',
      trace && (code === traced ? 'is-self' : trace.pre.has(code) ? 'is-pre' : trace.post.has(code) && 'is-post'),
    ].filter(Boolean).join(' ');
    const shared = {
      className,
      style: vars({ '--credits': Math.max(1, credits), '--lines': credits >= 4 ? 3 : credits === 3 ? 2 : 1 }),
      title: `${code} ${c?.name ?? ''}, ${credits} tín chỉ${c?.elective_group ? `, tự chọn ${groupLabel(c.elective_group)}` : ''}`,
      onMouseEnter: () => setTraced(code),
      onMouseLeave: () => setTraced(null),
    };
    const content = (
      <>
        <span className="slot-top">
          <span className="code">{code}</span>
          {(!flat || note) && <span>{note ?? `${credits} TC`}</span>}
        </span>
        <span className="slot-name">{c?.name ?? ''}</span>
      </>
    );
    return onPick ? (
      <button
        key={code}
        type="button"
        aria-pressed={state === 'failed'}
        onClick={() => onPick(code)}
        onFocus={() => setTraced(code)}
        onBlur={() => setTraced(null)}
        {...shared}
      >
        {content}
      </button>
    ) : (
      <div key={code} {...shared}>{content}</div>
    );
  }

  return (
    <div className="board-wrap">
      <div className={`board ${trace ? 'is-tracing' : ''}`} style={vars({ '--terms': semesters.length, '--rows': rows })}>
        <div className="board-axis" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ top: `calc(var(--head) + ${t} * var(--unit))` }}>{t}</span>
          ))}
        </div>
        {semesters.map((sem, i) => {
          const term = i + 1;
          const odd = (term % 2 === 1) === (startParity !== 'even');
          const over = limit !== null && (loads[i] ?? 0) > limit;
          return (
            <section
              key={term}
              aria-label={`Học kỳ ${term}`}
              className={`term ${over ? 'is-over' : ''} ${term % 2 === 0 ? 'is-year-end' : ''} ${term <= keptThrough ? 'is-kept' : ''}`}
            >
              <header className="term-head">
                <div>
                  <span className="term-name">HK {term}</span>
                  {!blank && <span className="term-load">{loads[i] ?? 0} TC</span>}
                </div>
                <div className="small muted">
                  <span>Năm {Math.ceil(term / 2)}</span>
                  <span>{term <= keptThrough ? 'giữ nguyên' : startParity && (odd ? 'kỳ lẻ' : 'kỳ chẵn')}</span>
                </div>
              </header>
              <div className="term-body">
                {sem.length === 0 && !blank && <p className="term-empty">Kỳ trống, chờ môn mở đúng kỳ</p>}
                {sem.map(slot)}
              </div>
            </section>
          );
        })}
        {limit !== null && (
          <div className="board-limit" style={vars({ '--limit': limit })} aria-hidden="true">
            <span>Tối đa {limit} tín chỉ</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** `keys` tắt khi vàng và xanh trên bảng đang mang nghĩa khác, để một màu không có hai chú thích. */
export function TraceLegend({ keys = true, children }: { keys?: boolean; children?: ReactNode }) {
  return (
    <div className="legend">
      <span><i className="key key-elective" /> Môn tự chọn</span>
      {children}
      <span className="max-lg:hidden">
        Rê chuột vào một môn để thấy
        {keys && <i className="key key-pre" />} môn phải học trước và
        {keys && <i className="key key-post" />} môn nó mở ra
      </span>
    </div>
  );
}
