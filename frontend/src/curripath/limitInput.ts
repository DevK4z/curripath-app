/** Miền giá trị trên giao diện, nằm trong miền máy chủ nhận (1..30 môn, 1..60 tín chỉ). */
export interface LimitRange {
  min: number;
  max: number;
}
export const COURSE_LIMIT: LimitRange = { min: 1, max: 20 };
export const CREDIT_LIMIT: LimitRange = { min: 3, max: 40 };

/** Giá trị dùng được ngay khi đang gõ, hoặc null khi ô trống, gõ dở hay ngoài miền. */
export function parseLimit(draft: string, { min, max }: LimitRange): number | null {
  const text = draft.trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

/** Giá trị khi rời ô hoặc bấm chạy: kẹp về miền hợp lệ; ô trống hay không phải số thì giữ `current`. */
export function commitLimit(draft: string, current: number, { min, max }: LimitRange): number {
  const text = draft.trim();
  const typed = text === '' ? NaN : Number(text);
  const value = Number.isFinite(typed) ? typed : Number.isFinite(current) ? current : min;
  return Math.min(max, Math.max(min, Math.round(value)));
}
