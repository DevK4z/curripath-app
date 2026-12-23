import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Info,
  Layers,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CourseItem,
  type CurriculumDetail,
  type ImpactAlgorithm,
  type ImpactResponse,
  type FailureRiskRankingResponse,
  type ScheduleResponse,
} from './client';
import type { PlannerConfig } from './PlannerTab';
import { UncertaintyPanel } from './UncertaintyPanel';

interface ImpactTabProps {
  curriculum: CurriculumDetail | null;
  baseline: ScheduleResponse | null;
  stale: boolean;
  passed: string[];
  forcedCourses: string[];
  config: PlannerConfig;
  onGoToPlanner: () => void;
  onUseSchedule: (schedule: ScheduleResponse) => void;
}

function hasSchedule(impact: ImpactResponse) {
  return ['optimal', 'feasible'].includes(impact.new_schedule.status);
}

function RiskRanking({
  ranking, algorithm, courseMap, onOpen, disabled,
}: {
  ranking: FailureRiskRankingResponse;
  algorithm: ImpactAlgorithm;
  courseMap: ReadonlyMap<string, CourseItem>;
  onOpen: (impact: ImpactResponse) => void;
  disabled: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const items = showAll ? ranking.items : ranking.items.slice(0, 10);
  const unknown = ranking.items.filter(({ impact }) => !hasSchedule(impact)).length;
  const approximate = algorithm === 'list_heuristic' ||
    ranking.items.some(({ impact }) => impact.new_schedule.status === 'feasible');

  return (
    <section className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] overflow-hidden" aria-label="Xếp hạng rủi ro trượt môn">
      <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--desk)]/50">
        <div role="status" className="num text-sm font-bold text-[var(--ink)]">
          {ranking.delayed_courses}/{ranking.total_courses} môn gây trễ · trễ tối đa {ranking.max_delay} kỳ
        </div>
        <p className="mt-1 text-xs text-[var(--ink-2)]">
          {approximate && 'Kết quả ước tính. '}
          {unknown > 0 && `Chưa xếp lại được ${unknown} môn. `}
          Chọn một dòng để xem mô phỏng. Số môn bị dời không tính môn học lại hoặc môn thay thế.
        </p>
      </div>
      <div className="overflow-auto max-h-[26rem]">
        <table className="w-full text-left text-xs min-w-[490px]" aria-label="Bảng xếp hạng môn găng">
          <thead className="sticky top-0 bg-[var(--paper)] text-[var(--ink-2)]">
            <tr className="border-b border-[var(--rule)]">
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Mã môn</th>
              <th className="hidden md:table-cell px-3 py-2">Tên học phần</th>
              <th className="px-3 py-2">Kỳ học</th>
              <th className="px-3 py-2 text-right">Độ trễ</th>
              <th className="px-3 py-2 text-right">Môn bị dời dây chuyền</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const valid = hasSchedule(item.impact);
              const delay = item.delay_semesters;
              return (
                <tr
                  key={item.code}
                  onClick={disabled ? undefined : () => onOpen(item.impact)}
                  className="num cursor-pointer border-b border-[var(--rule)]/60 last:border-0 hover:bg-[var(--brand-tint)] focus-within:bg-[var(--brand-tint)]"
                >
                  <td className="px-3 py-2 text-[var(--ink-2)]">{idx + 1}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Xem mô phỏng trượt ${item.code}`}
                      className="font-mono font-bold text-[var(--brand)]"
                    >
                      {item.code}
                    </button>
                  </td>
                  <td className="hidden md:table-cell px-3 py-2">{courseMap.get(item.code)?.name}</td>
                  <td className="px-3 py-2">HK {item.earliest_term}</td>
                  <td className="px-3 py-2 text-right font-semibold">
                    {!valid ? 'Chưa rõ' : delay > 0
                      ? <span className="text-[var(--red)]">+{delay} kỳ</span>
                      : `${delay} kỳ`}
                  </td>
                  <td className="px-3 py-2 text-right">{valid ? item.shifted_count : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ranking.items.length > 10 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
          className="w-full border-t border-[var(--rule)] py-2 text-xs font-semibold text-[var(--brand)]"
        >
          {showAll ? 'Thu gọn' : `Xem toàn bộ ${ranking.total_courses} môn`}
        </button>
      )}
    </section>
  );
}

export function ImpactTab({
  curriculum,
  baseline,
  stale,
  passed,
  forcedCourses,
  config,
  onGoToPlanner,
  onUseSchedule,
}: ImpactTabProps) {
  const [failed, setFailed] = useState<string[]>([]);
  const [allowSwap, setAllowSwap] = useState(false);
  const [algo, setAlgo] = useState<ImpactAlgorithm>('branch_and_bound');
  const [impact, setImpact] = useState<ImpactResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ranking, setRanking] = useState<FailureRiskRankingResponse | null>(null);
  const [rankingLoading, setRankingLoading] = useState(false);

  const busy = loading || rankingLoading;
  const detailsRef = useRef<HTMLDivElement>(null);

  function clearResults() {
    setRanking(null);
    setImpact(null);
    setError(null);
  }

  const courseMap = useMemo(
    () => new Map((curriculum?.courses ?? []).map((c) => [c.code, c])),
    [curriculum?.courses],
  );
  const failedSet = useMemo(() => new Set(failed), [failed]);

  const affectedMap = useMemo(() => {
    const m = new Map<string, { old_term: number; new_term: number }>();
    if (impact) {
      for (const a of impact.affected_courses) {
        m.set(a.code, { old_term: a.old_term, new_term: a.new_term });
      }
    }
    return m;
  }, [impact]);

  function toggleFailed(code: string) {
    setImpact(null);
    setError(null);
    setFailed((prev) =>
      prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code],
    );
  }

  function impactOptions() {
    if (!curriculum || !baseline) return null;
    return {
      baseline_semesters: baseline.semesters,
      max_courses: config.maxCourses,
      max_credits: config.maxCredits,
      start_term_parity: config.startParity,
      use_parity: config.useParity,
      use_coreqs: config.useCoreqs,
      forced_courses: forcedCourses,
      passed,
      allow_elective_substitution: allowSwap,
      algorithm: algo,
      custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
      custom_name: curriculum.name,
      custom_institution: curriculum.institution,
    };
  }

  async function handleAnalyze() {
    const options = impactOptions();
    if (!curriculum || !options || !failed.length) return;
    setLoading(true);
    setError(null);
    try {
      setImpact(await apiClient.impact(curriculum.id, { ...options, failed_courses: failed }));
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleRankAll() {
    const options = impactOptions();
    if (!curriculum || !options) return;
    setRankingLoading(true);
    clearResults();
    try {
      setRanking(await apiClient.rankFailureRisks(curriculum.id, {
        ...options,
        // N1 uses 1 s on CPython. WebAssembly needs more time for the same search.
        time_limit_per_course_s: apiClient.runsInBrowser ? 5 : 1,
      }));
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setRankingLoading(false);
    }
  }

  function openRankedImpact(result: ImpactResponse) {
    setFailed(result.failed_courses);
    setImpact(result);
    setError(null);
    requestAnimationFrame(() => {
      detailsRef.current?.focus({ preventScroll: true });
      detailsRef.current?.scrollIntoView?.({ block: 'start' });
    });
  }

  const replanned = impact && hasSchedule(impact);

  if (!baseline || baseline.semesters.length === 0) {
    return (
      <div className="flex-1 p-4 flex">
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] w-full flex flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="empty-icon">
            <AlertTriangle size={28} />
          </div>
          <h3>Chưa có lộ trình gốc để mô phỏng</h3>
          <p>
            Hãy tạo lộ trình ở tab <b>Lập lộ trình</b> trước, sau đó quay lại đây để kiểm tra tác động dây chuyền khi trượt một hoặc nhiều học phần.
          </p>
          <button type="button" onClick={onGoToPlanner} className="btn btn-main h-10 px-5 text-sm mt-1">
            <span>Mở tab Lập lộ trình</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="shrink-0 bg-[var(--paper)] border-b border-[var(--rule)] px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <span className="font-semibold text-[var(--ink)] flex items-center gap-1.5 text-[13px]">
          <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400" />
          <span>Mô phỏng trượt môn</span>
        </span>

        <span
          className={`num inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
            failed.length > 0
              ? 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/35'
              : 'bg-[var(--desk)] text-[var(--ink-2)] border-[var(--rule)]'
          }`}
        >
          {failed.length > 0 ? `Đã chọn ${failed.length} môn` : 'Chưa chọn môn'}
        </span>

        <span className="h-5 w-px bg-[var(--rule)] hidden md:block" aria-hidden="true" />

        <button
          type="button"
          aria-pressed={allowSwap}
          disabled={busy}
          onClick={() => {
            clearResults();
            setAllowSwap(!allowSwap);
          }}
          className="btn h-8 text-[11.5px]"
          title="Nếu trượt môn tự chọn, cho phép thay bằng môn tự chọn khác cùng nhóm"
        >
          {allowSwap && <Check size={12} />}
          <span>Đổi môn tự chọn thay thế</span>
        </button>

        <select
          value={algo}
          disabled={busy}
          onChange={(e) => {
            clearResults();
            setAlgo(e.target.value as ImpactAlgorithm);
          }}
          className="field h-8 text-xs"
          aria-label="Thuật toán xếp lại"
        >
          <option value="branch_and_bound">Tối ưu nhất (Branch &amp; Bound)</option>
          <option value="list_heuristic">Nhanh (Heuristic)</option>
        </select>

        <button
          type="button"
          disabled={busy || stale}
          onClick={() => void handleRankAll()}
          className="btn btn-main h-8.5"
          title="Mô phỏng lần lượt từng môn trong lộ trình gốc"
        >
          {rankingLoading ? <Loader2 size={14} className="animate-spin" /> : <Layers size={13} />}
          <span>{rankingLoading ? 'Đang quét...' : 'Quét toàn bộ môn găng (F5)'}</span>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={busy || (failed.length === 0 && !impact)}
            onClick={() => {
              setFailed([]);
              setImpact(null);
              setError(null);
            }}
            className="btn h-8.5"
          >
            <RefreshCw size={13} />
            <span>Chọn lại</span>
          </button>
          <button
            type="button"
            disabled={busy || failed.length === 0}
            onClick={() => void handleAnalyze()}
            className="btn btn-main h-8.5 px-4"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
            <span>{loading ? 'Đang phân tích...' : 'Phân tích tác động'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [&>*]:shrink-0">
        {stale && (
          <div role="status" className="note note-warn rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center gap-3">
            <Info size={15} className="shrink-0" />
            <span className="flex-1 min-w-[200px]">
              Bảng điểm hoặc ràng buộc đã thay đổi sau khi xếp lộ trình gốc.
            </span>
            <button
              type="button"
              onClick={onGoToPlanner}
              className="btn h-7.5 px-3 rounded-lg font-semibold text-xs"
            >
              Xếp lại ở Lộ trình
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5">
            <AlertCircle size={15} className="shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Đóng lỗi">
              <X size={14} />
            </button>
          </div>
        )}

        {ranking && !stale && (
          <RiskRanking
            ranking={ranking}
            algorithm={algo}
            courseMap={courseMap}
            onOpen={openRankedImpact}
            disabled={busy}
          />
        )}

        {/* Step 1: Course selector from baseline semesters */}
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[var(--ink)] flex items-center gap-2">
              <span className="num w-5 h-5 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] inline-grid place-items-center text-[11px]">
                1
              </span>
              <span>Bấm chọn các học phần giả lập trượt từ lộ trình gốc ({baseline.total_semesters} kỳ)</span>
            </div>
            {failed.length > 0 && !impact && (
              <span className="text-[11px] text-[var(--brand)] font-medium">
                Bấm “Phân tích tác động” để xem kết quả →
              </span>
            )}
          </div>

          {failed.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap text-xs">
              <span className="text-[11px] text-[var(--ink-2)] mr-1">Đang chọn trượt:</span>
              {failed.map((code) => (
                <button
                  key={code}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleFailed(code)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/35 hover:bg-red-500/25"
                  title="Bấm để bỏ chọn"
                >
                  <span>{code}</span>
                  <X size={11} />
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {baseline.semesters.map((sem, idx) => {
              const termCredits = baseline.official_comparison.per_term_credits[idx] ?? 0;
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--rule)] bg-[var(--paper)] p-2.5 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-2)]">
                    <span>Học kỳ {idx + 1}</span>
                    <span className="num font-normal">{termCredits} TC</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {sem.length === 0 ? (
                      <span className="text-[11px] italic text-[var(--ink-2)] py-1">Kỳ trống</span>
                    ) : (
                      sem.map((code) => {
                        const c = courseMap.get(code);
                        const isFailed = failedSet.has(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={isFailed}
                            disabled={busy}
                            onClick={() => toggleFailed(code)}
                            title={c ? `${c.code} — ${c.name} (${c.credits} TC)` : code}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 transition-colors ${
                              isFailed
                                ? 'bg-red-500/15 border-red-500/60 text-red-800 dark:text-red-200'
                                : 'bg-[var(--paper)] border-[var(--rule)] text-[var(--ink)] hover:border-red-400/60 hover:bg-red-500/5'
                            }`}
                          >
                            <span className={`font-mono font-bold text-[11px] shrink-0 ${isFailed ? 'line-through' : ''}`}>
                              {code}
                            </span>
                            <span className="truncate text-[11px] text-[var(--ink-2)] flex-1">
                              {c?.name ?? ''}
                            </span>
                            {isFailed && <X size={12} className="text-red-600 dark:text-red-400 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {impact && !replanned && (
          <div ref={detailsRef} tabIndex={-1} role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>
              {impact.warning ?? 'Không thể xếp lại lộ trình với ràng buộc hiện tại.'} Hãy thử tăng số môn hoặc số tín chỉ tối đa ở tab Lập lộ trình.
            </span>
          </div>
        )}

        {impact && replanned && (
          <div
            ref={detailsRef}
            tabIndex={-1}
            role="region"
            aria-label={`Mô phỏng trượt ${impact.failed_courses.join(', ')}`}
            className="flex flex-col gap-4"
          >
            {/* KPI Result Strip */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div
                className={`rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 border-l-4 ${
                  impact.delay_semesters > 0
                    ? 'border-l-red-500'
                    : 'border-l-emerald-500'
                }`}
              >
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-2)]">
                  <span>Độ trễ tốt nghiệp</span>
                  {impact.delay_semesters > 0 ? (
                    <AlertTriangle size={14} className="text-red-600 dark:text-red-400" />
                  ) : (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <div
                  className={`num text-2xl font-bold mt-1 ${
                    impact.delay_semesters > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {impact.delay_semesters > 0
                    ? `+${impact.delay_semesters} học kỳ`
                    : impact.delay_semesters === 0
                      ? 'Không trễ'
                      : `${impact.delay_semesters} kỳ`}
                </div>
                <div className="num text-[11.5px] text-[var(--ink-2)] mt-1">
                  Gốc {impact.baseline_semesters} kỳ → Mới {impact.new_semesters} kỳ
                </div>
              </div>

              <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 border-l-4 border-l-slate-400 dark:border-l-slate-500">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-2)]">
                  <span>Kỳ giữ nguyên</span>
                  <Lock size={14} className="text-[var(--ink-2)]" />
                </div>
                <div className="num text-2xl font-bold mt-1 text-[var(--ink)]">
                  {impact.fail_term === 1 ? 'HK 1' : `HK 1 – HK ${impact.fail_term}`}
                </div>
                <div className="text-[11.5px] text-[var(--ink-2)] mt-1">
                  Các môn đã qua được giữ nguyên; chỉ xếp lại từ HK {impact.fail_term + 1}.
                </div>
              </div>

              <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 border-l-4 border-l-amber-500">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-2)]">
                  <span>Học phần bị dời / đổi</span>
                  <Layers size={14} className="text-amber-600 dark:text-amber-400" />
                </div>
                <div className="num text-2xl font-bold mt-1 text-amber-700 dark:text-amber-400">
                  {impact.affected_courses.length} môn
                </div>
                <div className="text-[11.5px] text-[var(--ink-2)] mt-1 truncate" title={impact.failed_courses.join(', ')}>
                  Từ {impact.failed_courses.length} môn trượt: {impact.failed_courses.join(', ')}
                </div>
              </div>
            </div>

            {impact.warning && (
              <div className="note note-warn rounded-xl px-4 py-2.5 text-xs flex items-start gap-2.5">
                <Info size={15} className="shrink-0 mt-0.5" />
                <span>{impact.warning}</span>
              </div>
            )}

            {/* Affected courses table */}
            {impact.affected_courses.length > 0 && (
              <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[var(--rule)] bg-[var(--desk)]/60 text-xs font-bold text-[var(--ink)]">
                  Danh sách học phần bị ảnh hưởng dây chuyền
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[var(--rule)] text-[11px] text-[var(--ink-2)] bg-[var(--desk)]/25">
                        <th className="py-2.5 px-4">Mã HP</th>
                        <th className="py-2.5 px-4">Tên học phần</th>
                        <th className="py-2.5 px-4">Loại</th>
                        <th className="py-2.5 px-4">Kỳ gốc</th>
                        <th className="py-2.5 px-4">Kỳ mới</th>
                        <th className="py-2.5 px-4 text-right">Chênh lệch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {impact.affected_courses.map((item) => {
                        const delta = item.old_term > 0 ? item.new_term - item.old_term : 0;
                        const isDirectFail = impact.failed_courses.includes(item.code);
                        const isSub = item.old_term === 0;
                        return (
                          <tr
                            key={item.code}
                            className="border-b border-[var(--rule)]/60 last:border-b-0 hover:bg-[var(--desk)]/30"
                          >
                            <td className="py-2.5 px-4 font-mono font-bold text-[var(--ink)]">
                              {item.code}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--ink)]">
                              {courseMap.get(item.code)?.name ?? item.code}
                            </td>
                            <td className="py-2.5 px-4">
                              {isDirectFail ? (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-red-500/12 text-red-700 dark:text-red-300">
                                  Học lại
                                </span>
                              ) : isSub ? (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-blue-500/12 text-blue-700 dark:text-blue-300">
                                  Thay thế
                                </span>
                              ) : (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-500/12 text-amber-800 dark:text-amber-300">
                                  Dời dây chuyền
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 num text-[var(--ink-2)]">
                              {isSub ? '—' : `HK ${item.old_term}`}
                            </td>
                            <td className="py-2.5 px-4 num font-semibold text-[var(--brand)]">
                              HK {item.new_term}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <span
                                className={`num inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold ${
                                  isSub
                                    ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                                    : delta > 0
                                      ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                                      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {isSub ? 'Mới' : delta > 0 ? `+${delta} kỳ` : `${delta} kỳ`}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* New schedule preview */}
            <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[var(--ink)] flex items-center gap-2">
                  <span className="num w-5 h-5 rounded-full bg-[var(--brand-tint)] text-[var(--brand)] inline-grid place-items-center text-[11px]">
                    2
                  </span>
                  <span>Lộ trình đề xuất mới ({impact.new_semesters} kỳ)</span>
                </div>
                <button
                  type="button"
                  onClick={() => onUseSchedule(impact.new_schedule)}
                  className="btn btn-main h-8.5"
                >
                  <CheckCircle2 size={14} />
                  <span>Áp dụng lộ trình này</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                {impact.new_schedule.semesters.map((sem, idx) => {
                  const termNum = idx + 1;
                  const isLockedTerm = termNum <= impact.fail_term;
                  const termCredits = impact.new_schedule.official_comparison.per_term_credits[idx] ?? 0;
                  return (
                    <div
                      key={idx}
                      className={`rounded-xl border p-2.5 flex flex-col gap-2 ${
                        isLockedTerm
                          ? 'border-[var(--rule)] bg-[var(--desk)]/45 opacity-80'
                          : 'border-[var(--rule)] bg-[var(--paper)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-bold text-[var(--ink)] inline-flex items-center gap-1">
                          {isLockedTerm && <Lock size={10} className="text-[var(--ink-2)]" />}
                          HK {termNum}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] px-1.5 py-px rounded bg-[var(--paper)] border border-[var(--rule)] text-[var(--ink-2)]">
                            {isLockedTerm ? 'Giữ nguyên' : 'Xếp lại'}
                          </span>
                          <span className="num text-[var(--ink-2)]">{termCredits} TC</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        {sem.length === 0 ? (
                          <span className="text-[11px] italic text-[var(--ink-2)] py-1">Kỳ trống</span>
                        ) : (
                          sem.map((code) => {
                            const c = courseMap.get(code);
                            const aff = affectedMap.get(code);
                            const isSub = aff?.old_term === 0;
                            return (
                              <div
                                key={code}
                                title={c ? `${c.code} — ${c.name} (${c.credits} TC)` : code}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 ${
                                  isSub
                                    ? 'border-blue-500/45 bg-blue-500/10'
                                    : aff
                                      ? 'border-amber-500/50 bg-amber-500/10'
                                      : 'border-[var(--rule)] bg-[var(--paper)]'
                                }`}
                              >
                                <span className="font-mono font-semibold text-[11px] text-[var(--ink)] shrink-0">
                                  {code}
                                </span>
                                <span className="truncate text-[11px] text-[var(--ink-2)] flex-1">
                                  {c?.name ?? ''}
                                </span>
                                {aff && (
                                  <span
                                    className={`num text-[9.5px] font-mono font-semibold px-1 py-px rounded shrink-0 ${
                                      isSub
                                        ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                                        : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    {isSub ? 'Mới' : `${aff.old_term}→${aff.new_term}`}
                                  </span>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {curriculum && (
          <UncertaintyPanel curriculum={curriculum} baseline={baseline} passed={passed} config={config} />
        )}
      </div>
    </div>
  );
}
