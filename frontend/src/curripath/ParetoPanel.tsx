import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  GitFork,
  Loader2,
  Play,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type BalanceMetric,
  type CurriculumDetail,
  type ParetoPointOut,
  type ParetoResponse,
  type ScheduleResponse,
} from './client';
import type { PlannerConfig } from './PlannerTab';

interface ParetoPanelProps {
  curriculum: CurriculumDetail;
  passed: string[];
  forcedCourses: string[];
  config: PlannerConfig;
  hasCycle: boolean;
  onApplySchedule: (res: ScheduleResponse) => void;
}

const fmt = (value: number, digits = 2) =>
  value.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function strategyLabel(strategy: string): string {
  if (strategy.startsWith('local_balance') || strategy.startsWith('stretch_balance')) {
    return 'Cân bằng tải tín chỉ';
  }
  if (strategy.startsWith('local_preference') || strategy.startsWith('pref_first')) {
    return 'Ưu tiên sở thích';
  }
  if (strategy.startsWith('local_tradeoff') || strategy.startsWith('blended_pref')) {
    return 'Cân đối đa mục tiêu';
  }
  if (strategy === 'branch_and_bound') return 'Nhánh & cận (H nhỏ nhất)';
  if (strategy === 'list_heuristic' || strategy.startsWith('critical_path')) return 'Đường găng';
  if (strategy.startsWith('heavy_first')) return 'Ưu tiên môn nặng';
  if (strategy.startsWith('light_first')) return 'Ưu tiên môn nhẹ';
  if (strategy.startsWith('course_cap_')) return 'Giới hạn số môn/kỳ';
  if (strategy.startsWith('randomized_')) return 'Tìm kiếm đa dạng';
  return strategy;
}

function toScheduleResponse(
  curriculum: CurriculumDetail,
  point: ParetoPointOut,
  runtimeMs: number,
  metric: BalanceMetric,
): ScheduleResponse {
  const officialTerms = curriculum.courses
    .map((c) => c.recommended_term)
    .filter((t): t is number => t != null);
  const officialMax = officialTerms.length > 0 ? Math.max(...officialTerms) : null;
  const metricLabel = metric === 'std' ? `σ = ${fmt(point.credit_std)}` : `max−min = ${point.credit_range}`;
  return {
    status: 'feasible',
    semesters: point.semesters,
    total_semesters: point.total_semesters,
    lb: 0,
    ub: point.total_semesters,
    gap: null,
    runtime_ms: runtimeMs,
    algorithm: `pareto:${point.strategy}`,
    stop_reason: `Biên Pareto (${metricLabel}, sở thích = ${fmt(point.preference_score, 1)})`,
    nodes_explored: 0,
    warning: null,
    official_comparison: {
      official_semesters: officialMax,
      optimized_semesters: point.total_semesters,
      saved_semesters: officialMax != null ? officialMax - point.total_semesters : null,
      per_term_credits: point.per_term_credits,
      total_scheduled_credits: point.total_scheduled_credits,
    },
  };
}

export function ParetoPanel({
  curriculum,
  passed,
  forcedCourses,
  config,
  hasCycle,
  onApplySchedule,
}: ParetoPanelProps) {
  const [metric, setMetric] = useState<BalanceMetric>('std');
  const [extraTerms, setExtraTerms] = useState(3);
  const [prefs, setPrefs] = useState<Array<{ code: string; weight: number }>>([]);
  const [result, setResult] = useState<ParetoResponse | null>(null);
  const [resultKey, setResultKey] = useState<string>('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const constraintKey = useMemo(
    () =>
      JSON.stringify([
        passed.slice().sort(),
        forcedCourses.slice().sort(),
        config.maxCourses,
        config.maxCredits,
        config.startParity,
        config.useParity,
        config.useCoreqs,
      ]),
    [passed, forcedCourses, config.maxCourses, config.maxCredits, config.startParity, config.useParity, config.useCoreqs],
  );
  const isStale = result !== null && resultKey !== constraintKey;

  const courseMap = useMemo(
    () => new Map(curriculum.courses.map((c) => [c.code, c])),
    [curriculum.courses],
  );
  const passedSet = useMemo(() => new Set(passed), [passed]);
  const availableCourses = useMemo(
    () => curriculum.courses.filter((c) => !passedSet.has(c.code) && !prefs.some((p) => p.code === c.code)),
    [curriculum.courses, passedSet, prefs],
  );

  async function handleRun() {
    setLoading(true);
    setError(null);
    try {
      const prefMap: Record<string, number> = {};
      for (const p of prefs) {
        if (p.weight > 0 && courseMap.has(p.code)) {
          prefMap[p.code] = p.weight;
        }
      }
      const res = await apiClient.pareto(curriculum.id, {
        max_courses: config.maxCourses,
        max_credits: config.maxCredits,
        start_term_parity: config.startParity,
        use_parity: config.useParity,
        use_coreqs: config.useCoreqs,
        forced_courses: forcedCourses,
        passed,
        preferences: prefMap,
        balance_metric: metric,
        extra_terms: extraTerms,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      setResult(res);
      setResultKey(constraintKey);
      setSelectedIdx(0);
    } catch (err) {
      setResult(null);
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  const frontier = result?.frontier ?? [];
  const selected = frontier[selectedIdx] ?? null;

  return (
    <section className="cp-card p-4 flex flex-col gap-3" aria-labelledby="pareto-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitFork size={15} className="text-[var(--accent)]" />
          <h3 id="pareto-title" className="text-xs font-bold text-[var(--text-primary)]">
            Biên Pareto đa mục tiêu
          </h3>
          <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--cp-accent-soft)] text-[var(--accent)] font-medium">
            Số kỳ · Cân bằng tải · Sở thích
          </span>
        </div>

        <button
          type="button"
          disabled={loading || hasCycle}
          onClick={() => void handleRun()}
          className="cp-btn-primary h-8.5 px-4"
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
          <span>{loading ? 'Đang tìm biên...' : 'Tính biên Pareto'}</span>
        </button>
      </div>

      <p className="text-[11.5px] text-[var(--text-secondary)]">
        Khám phá các lộ trình không bị trội theo 3 tiêu chí: cực tiểu số học kỳ (<b>H</b>), cực tiểu độ lệch tải tín chỉ
        và cực đại điểm sở thích học sớm. Bấm vào bất kỳ điểm nào trên biểu đồ để xem chi tiết và áp dụng.
      </p>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span className="text-[var(--text-secondary)]">Thước đo lệch tải</span>
          <select
            value={metric}
            onChange={(e) => {
              setMetric(e.target.value as BalanceMetric);
              setResult(null);
            }}
            className="cp-select h-8 text-xs"
          >
            <option value="std">Độ lệch chuẩn (σ)</option>
            <option value="range">Biên độ (max − min)</option>
          </select>
        </label>

        <label className="flex items-center gap-1.5">
          <span className="text-[var(--text-secondary)]">Mở rộng thêm</span>
          <select
            value={extraTerms}
            onChange={(e) => {
              setExtraTerms(Number(e.target.value));
              setResult(null);
            }}
            className="cp-select h-8 text-xs"
          >
            <option value={1}>+1 kỳ</option>
            <option value={2}>+2 kỳ</option>
            <option value={3}>+3 kỳ</option>
            <option value={4}>+4 kỳ</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <Plus size={13} className="text-[var(--text-secondary)]" />
          <select
            value=""
            aria-label="Thêm môn muốn học sớm"
            onChange={(e) => {
              const code = e.target.value;
              if (!code) return;
              setPrefs((prev) => [...prev, { code, weight: 3 }]);
              setResult(null);
            }}
            className="cp-select h-8 text-xs max-w-[230px]"
          >
            <option value="" disabled>
              Ưu tiên học sớm môn…
            </option>
            {availableCourses.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Preferred course pills */}
      {prefs.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)]">
            <Sparkles size={12} />
            Trọng số sở thích:
          </span>
          {prefs.map((p) => (
            <span
              key={p.code}
              title={courseMap.get(p.code)?.name ?? p.code}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cp-accent-border)] bg-[var(--cp-accent-soft)] pl-2.5 pr-1.5 py-1"
            >
              <span className="font-mono font-semibold text-[11px]">{p.code}</span>
              <select
                aria-label={`Trọng số sở thích ${p.code}`}
                value={p.weight}
                onChange={(e) => {
                  const w = Number(e.target.value);
                  setPrefs((prev) => prev.map((item) => (item.code === p.code ? { ...item, weight: w } : item)));
                  setResult(null);
                }}
                className="cp-input h-6 px-1 text-[11px] font-semibold bg-[var(--bg-panel)]"
              >
                {[1, 2, 3, 4, 5].map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={`Bỏ ưu tiên ${p.code}`}
                onClick={() => {
                  setPrefs((prev) => prev.filter((item) => item.code !== p.code));
                  setResult(null);
                }}
                className="text-[var(--text-secondary)] hover:text-red-600 dark:hover:text-red-400"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5"
        >
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result?.warning && (
        <div className="notice-amber rounded-xl px-4 py-2.5 text-xs flex items-center gap-2.5">
          <AlertCircle size={15} className="shrink-0" />
          <span>{result.warning}</span>
        </div>
      )}

      {isStale && (
        <div role="status" className="notice-amber rounded-xl px-4 py-2 text-xs flex flex-wrap items-center gap-2.5">
          <AlertCircle size={14} className="shrink-0" />
          <span className="flex-1">Bảng điểm hoặc ràng buộc đã thay đổi. Hãy tính lại biên Pareto để cập nhật.</span>
        </div>
      )}

      {result && frontier.length > 0 && selected && (
        <div className="cp-fade-in grid grid-cols-1 lg:grid-cols-5 gap-4 pt-1">
          {/* 2D Scatter plot */}
          <div className="lg:col-span-3 flex flex-col gap-2">
            <ParetoScatterChart
              frontier={frontier}
              selectedIdx={selectedIdx}
              metric={result.balance_metric}
              hasPrefs={prefs.length > 0}
              onSelect={setSelectedIdx}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] cp-num">
              <span>
                {frontier.length} điểm trên biên / {result.candidates_evaluated} ứng viên đã duyệt
              </span>
              <span>{result.runtime_ms.toFixed(1)} ms</span>
            </div>
          </div>

          {/* Selected point details */}
          <div className="lg:col-span-2 rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] p-3.5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Phương án đang chọn (#{selectedIdx + 1}/{frontier.length})
                </div>
                <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                  {selected.total_semesters} học kỳ · {strategyLabel(selected.strategy)}
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2">
                <dt className="text-[10.5px] text-[var(--text-secondary)]">Độ lệch σ</dt>
                <dd className="cp-num text-sm font-bold text-[var(--text-primary)] mt-0.5">
                  {fmt(selected.credit_std)}
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2">
                <dt className="text-[10.5px] text-[var(--text-secondary)]">Biên độ</dt>
                <dd className="cp-num text-sm font-bold text-[var(--text-primary)] mt-0.5">
                  {selected.credit_range} TC
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2">
                <dt className="text-[10.5px] text-[var(--text-secondary)]">Sở thích</dt>
                <dd className="cp-num text-sm font-bold text-[var(--accent)] mt-0.5">
                  {fmt(selected.preference_score, 1)}
                </dd>
              </div>
            </dl>

            {/* Mini bar chart of per-semester credits */}
            <div className="flex flex-col gap-1.5">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                Phân bố tín chỉ từng học kỳ ({selected.total_scheduled_credits} TC)
              </div>
              <div className="flex items-end gap-1.5 h-20 border-b border-[var(--border)] px-1">
                {(() => {
                  const maxLoad = Math.max(1, ...selected.per_term_credits);
                  return selected.per_term_credits.map((tc, i) => (
                    <div
                      key={i}
                      title={`HK ${i + 1}: ${tc} TC (${selected.semesters[i]?.length ?? 0} môn)`}
                      className="flex-1 min-w-[14px] h-full flex flex-col items-center justify-end gap-0.5"
                    >
                      <span className="cp-num text-[9.5px] text-[var(--text-secondary)] leading-none">{tc}</span>
                      <span
                        className="w-full max-w-[26px] rounded-t bg-[var(--accent)]/85 transition-all duration-200"
                        style={{ height: `${Math.max(4, Math.round((tc / maxLoad) * 60))}px` }}
                      />
                    </div>
                  ));
                })()}
              </div>
              <div className="flex gap-1.5 px-1" aria-hidden="true">
                {selected.per_term_credits.map((_, i) => (
                  <span key={i} className="flex-1 min-w-[14px] text-center text-[9.5px] text-[var(--text-secondary)] cp-num">
                    K{i + 1}
                  </span>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={isStale}
              onClick={() => onApplySchedule(toScheduleResponse(curriculum, selected, result.runtime_ms, result.balance_metric))}
              className="cp-btn-primary h-8.5 w-full mt-auto justify-center"
            >
              <Check size={14} />
              <span>Áp dụng lộ trình này</span>
            </button>
          </div>
        </div>
      )}

      {/* Compact frontier points strip for fast keyboard/click selection */}
      {result && frontier.length > 1 && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--border)]">
          {frontier.map((pt, i) => {
            const active = i === selectedIdx;
            return (
              <button
                key={`${pt.total_semesters}-${pt.credit_imbalance}-${pt.preference_score}-${i}`}
                type="button"
                onClick={() => setSelectedIdx(i)}
                className={`cp-num px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--cp-accent-soft)] text-[var(--accent)] font-bold'
                    : 'border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:border-[var(--accent)]/60'
                }`}
              >
                {pt.total_semesters} kỳ · {result.balance_metric === 'std' ? `σ=${fmt(pt.credit_std)}` : `Δ=${pt.credit_range}`}
                {prefs.length > 0 ? ` · P=${fmt(pt.preference_score, 0)}` : ''}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface ScatterProps {
  frontier: ParetoPointOut[];
  selectedIdx: number;
  metric: BalanceMetric;
  hasPrefs: boolean;
  onSelect: (idx: number) => void;
}

function ParetoScatterChart({ frontier, selectedIdx, metric, hasPrefs, onSelect }: ScatterProps) {
  const width = 560;
  const height = 270;
  const pad = { top: 22, right: 26, bottom: 44, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const hVals = frontier.map((p) => p.total_semesters);
  const yVals = frontier.map((p) => p.credit_imbalance);
  const pVals = frontier.map((p) => p.preference_score);

  const minH = Math.min(...hVals);
  const maxH = Math.max(...hVals);
  const hSpan = maxH - minH;
  const xMin = hSpan === 0 ? minH - 1 : minH - 0.35;
  const xMax = hSpan === 0 ? maxH + 1 : maxH + 0.35;

  const maxY = Math.max(...yVals);
  const yMin = 0;
  const yMax = maxY <= 0 ? 1 : maxY * 1.18;

  const minP = Math.min(...pVals);
  const maxP = Math.max(...pVals);
  const pSpan = maxP - minP;

  const xOf = (h: number) => pad.left + ((h - xMin) / (xMax - xMin)) * plotW;
  const yOf = (y: number) => pad.top + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  // Build integer ticks on X-axis (semesters)
  const xTicks: number[] = [];
  for (let h = Math.floor(minH); h <= Math.ceil(maxH); h++) {
    xTicks.push(h);
  }
  const yTickCount = 4;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => (yMax / yTickCount) * i);

  // Polyline linking the best-balanced point per semester count (visual frontier curve)
  const envelopeByH = new Map<number, ParetoPointOut>();
  for (const pt of frontier) {
    const prev = envelopeByH.get(pt.total_semesters);
    if (!prev || pt.credit_imbalance < prev.credit_imbalance) {
      envelopeByH.set(pt.total_semesters, pt);
    }
  }
  const polylinePoints = Array.from(envelopeByH.values())
    .sort((a, b) => a.total_semesters - b.total_semesters)
    .map((pt) => `${xOf(pt.total_semesters).toFixed(1)},${yOf(pt.credit_imbalance).toFixed(1)}`)
    .join(' ');

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] p-2 overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[360px] select-none"
        role="img"
        aria-label="Biểu đồ scatter 2D biên Pareto giữa số học kỳ và độ lệch tải tín chỉ"
      >
        {/* Horizontal gridlines + Y ticks */}
        {yTicks.map((val, i) => {
          const y = yOf(val);
          return (
            <g key={`y-${i}`}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.1}
                strokeDasharray={i === 0 ? undefined : '3 3'}
              />
              <text
                x={pad.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={10.5}
                fill="currentColor"
                opacity={0.62}
              >
                {metric === 'std' ? val.toFixed(1) : val.toFixed(val % 1 === 0 ? 0 : 1)}
              </text>
            </g>
          );
        })}

        {/* X axis ticks */}
        {xTicks.map((h) => {
          const x = xOf(h);
          return (
            <g key={`x-${h}`}>
              <line
                x1={x}
                x2={x}
                y1={pad.top + plotH}
                y2={pad.top + plotH + 5}
                stroke="currentColor"
                strokeOpacity={0.28}
              />
              <text
                x={x}
                y={pad.top + plotH + 18}
                textAnchor="middle"
                fontSize={10.5}
                fill="currentColor"
                opacity={0.68}
              >
                {h} kỳ
              </text>
            </g>
          );
        })}

        {/* Axes lines */}
        <line
          x1={pad.left}
          x2={pad.left}
          y1={pad.top}
          y2={pad.top + plotH}
          stroke="currentColor"
          strokeOpacity={0.28}
        />
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
          stroke="currentColor"
          strokeOpacity={0.28}
        />

        {/* Axis labels */}
        <text
          x={pad.left + plotW / 2}
          y={height - 8}
          textAnchor="middle"
          fontSize={11}
          fontWeight={600}
          fill="currentColor"
          opacity={0.78}
        >
          Số học kỳ (H) — càng nhỏ càng tốt
        </text>
        <text
          transform={`translate(15, ${pad.top + plotH / 2}) rotate(-90)`}
          textAnchor="middle"
          fontSize={11}
          fontWeight={600}
          fill="currentColor"
          opacity={0.78}
        >
          {metric === 'std' ? 'Độ lệch chuẩn tải (σ)' : 'Biên độ tải (max − min)'}
        </text>

        {/* Tradeoff envelope polyline */}
        {envelopeByH.size >= 2 && (
          <polyline
            points={polylinePoints}
            fill="none"
            stroke="var(--accent)"
            strokeOpacity={0.45}
            strokeWidth={2}
            strokeDasharray="5 4"
          />
        )}

        {/* Data points */}
        {frontier.map((pt, idx) => {
          const cx = xOf(pt.total_semesters);
          const cy = yOf(pt.credit_imbalance);
          const isSelected = idx === selectedIdx;
          const prefRatio = hasPrefs && pSpan > 0 ? (pt.preference_score - minP) / pSpan : 0;
          const r = isSelected ? 8.5 : hasPrefs ? 5.5 + prefRatio * 3 : 6.5;
          const fill = isSelected ? 'var(--accent)' : prefRatio > 0.65 ? '#10b981' : 'var(--accent)';
          return (
            <g
              key={`${pt.total_semesters}-${pt.credit_imbalance}-${pt.preference_score}-${idx}`}
              role="button"
              tabIndex={0}
              aria-label={`Phương án ${idx + 1}: ${pt.total_semesters} kỳ, độ lệch ${fmt(pt.credit_imbalance)}, sở thích ${fmt(pt.preference_score, 1)}`}
              onClick={() => onSelect(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(idx);
                }
              }}
              style={{ cursor: 'pointer', outline: 'none' }}
            >
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={r + 5}
                  fill="var(--accent)"
                  fillOpacity={0.2}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={fill}
                fillOpacity={isSelected ? 1 : 0.85}
                stroke="var(--bg-panel)"
                strokeWidth={2}
              />
              <text
                x={cx}
                y={cy - r - 5}
                textAnchor="middle"
                fontSize={10}
                fontWeight={isSelected ? 700 : 500}
                fill="currentColor"
                opacity={isSelected ? 0.95 : 0.65}
              >
                {pt.total_semesters}k
              </text>
            </g>
          );
        })}
      </svg>
      {hasPrefs && pSpan > 0 && (
        <div className="flex items-center justify-end gap-3 px-2 pb-1 text-[10.5px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent)] inline-block" />
            Cân bằng / Nhanh
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
            Điểm sở thích cao (chấm lớn hơn)
          </span>
        </div>
      )}
    </div>
  );
}
