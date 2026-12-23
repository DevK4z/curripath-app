import { useMemo, useState } from 'react';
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
  type CurriculumDetail,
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
  const [algo, setAlgo] = useState<'branch_and_bound' | 'list_heuristic'>('branch_and_bound');
  const [impact, setImpact] = useState<ImpactResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ranking, setRanking] = useState<FailureRiskRankingResponse | null>(null);
  const [rankingLoading, setRankingLoading] = useState(false);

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

  async function handleAnalyze() {
    if (!curriculum || !baseline) return;
    if (failed.length === 0) {
      setError('Vui lòng chọn ít nhất một học phần giả lập trượt.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.impact(curriculum.id, {
        baseline_semesters: baseline.semesters,
        failed_courses: failed,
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
      });
      setImpact(res);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }


  async function handleRankAll() {
    if (!curriculum || !baseline) return;
    setRankingLoading(true);
    setError(null);
    setRanking(null);
    setImpact(null);
    try {
      const res = await apiClient.rankFailureRisks(curriculum.id, {
        baseline_semesters: baseline.semesters,
        max_courses: config.maxCourses,
        max_credits: config.maxCredits,
        start_term_parity: config.startParity,
        use_parity: config.useParity,
        use_coreqs: config.useCoreqs,
        forced_courses: forcedCourses,
        passed,
        time_limit_s: 1,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      setRanking(res);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setRankingLoading(false);
    }
  }

  function openRankedImpact(code: string, result: ImpactResponse) {
    setFailed([code]);
    setAllowSwap(false);
    setImpact(result);
    setError(null);
  }

  const replanned = !!impact && ['optimal', 'feasible'].includes(impact.new_schedule.status);

  if (!baseline || baseline.semesters.length === 0) {
    return (
      <div className="flex-1 p-4 flex">
        <div className="cp-card empty-workspace w-full">
          <div className="empty-icon">
            <AlertTriangle size={28} />
          </div>
          <h3>Chưa có lộ trình gốc để mô phỏng</h3>
          <p>
            Hãy tạo lộ trình ở tab <b>Lập lộ trình</b> trước, sau đó quay lại đây để kiểm tra tác động dây chuyền khi trượt một hoặc nhiều học phần.
          </p>
          <button type="button" onClick={onGoToPlanner} className="cp-btn-primary h-10 px-5 text-sm mt-1">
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
      <div className="shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5 text-[13px]">
          <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400" />
          <span>Mô phỏng trượt môn</span>
        </span>

        <span
          className={`cp-num inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
            failed.length > 0
              ? 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/35'
              : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)]'
          }`}
        >
          {failed.length > 0 ? `Đã chọn ${failed.length} môn` : 'Chưa chọn môn'}
        </span>

        <span className="h-5 w-px bg-[var(--border)] hidden md:block" aria-hidden="true" />

        <button
          type="button"
          aria-pressed={allowSwap}
          onClick={() => setAllowSwap((v) => !v)}
          className="cp-btn-secondary h-8 text-[11.5px]"
          title="Nếu trượt môn tự chọn, cho phép thay bằng môn tự chọn khác cùng nhóm"
        >
          {allowSwap && <Check size={12} />}
          <span>Đổi môn tự chọn thay thế</span>
        </button>

        <select
          value={algo}
          onChange={(e) => setAlgo(e.target.value as 'branch_and_bound' | 'list_heuristic')}
          className="cp-select h-8 text-xs"
          aria-label="Thuật toán xếp lại"
        >
          <option value="branch_and_bound">Tối ưu nhất (Branch &amp; Bound)</option>
          <option value="list_heuristic">Nhanh (Heuristic)</option>
        </select>


          <button
            type="button"
            disabled={rankingLoading || loading}
            onClick={() => void handleRankAll()}
            className="cp-btn-secondary h-8.5"
            title="Mô phỏng lần lượt từng môn trong lộ trình gốc"
          >
            {rankingLoading ? <Loader2 size={14} className="animate-spin" /> : <Layers size={13} />}
            <span>{rankingLoading ? 'Đang quét...' : 'Quét toàn bộ môn găng (F5)'}</span>
          </button>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={failed.length === 0 && !impact}
            onClick={() => {
              setFailed([]);
              setImpact(null);
              setError(null);
            }}
            className="cp-btn-secondary h-8.5"
          >
            <RefreshCw size={13} />
            <span>Chọn lại</span>
          </button>
          <button
            type="button"
            disabled={loading || failed.length === 0}
            onClick={() => void handleAnalyze()}
            className="cp-btn-primary h-8.5 px-4"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
            <span>{loading ? 'Đang phân tích...' : 'Phân tích tác động'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [&>*]:shrink-0">
        {stale && (
          <div role="status" className="notice-amber rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center gap-3">
            <Info size={15} className="shrink-0" />
            <span className="flex-1 min-w-[200px]">
              Bảng điểm hoặc ràng buộc đã thay đổi sau khi xếp lộ trình gốc.
            </span>
            <button
              type="button"
              onClick={onGoToPlanner}
              className="notice-action h-7.5 px-3 rounded-lg font-semibold text-xs"
            >
              Xếp lại ở Lộ trình
            </button>
          </div>
        )}

        {error && (
          <div className="cp-fade-in rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5">
            <AlertCircle size={15} className="shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Đóng lỗi">
              <X size={14} />
            </button>
          </div>
        )}


        {ranking && (
          <section className="cp-card overflow-hidden cp-fade-in">
            <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]/50">
              <div className="text-sm font-bold text-[var(--text-primary)]">Xếp hạng rủi ro trượt môn</div>
              <div className="grid grid-cols-3 gap-3 mt-3">
                <div><div className="text-[10px] text-[var(--text-secondary)]">Tổng môn được quét</div><div className="cp-num text-xl font-bold">{ranking.total_courses}</div></div>
                <div><div className="text-[10px] text-[var(--text-secondary)]">Môn gây trễ</div><div className="cp-num text-xl font-bold text-red-600">{ranking.delayed_courses}</div></div>
                <div><div className="text-[10px] text-[var(--text-secondary)]">Trễ tối đa</div><div className="cp-num text-xl font-bold">{ranking.max_delay} kỳ</div></div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[560px]">
                <thead><tr className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border)]">
                  <th className="px-4 py-2">#</th><th className="px-4 py-2">Mã môn</th><th className="px-4 py-2">Tên học phần</th><th className="px-4 py-2 text-right">Trễ</th><th className="px-4 py-2 text-right">Môn bị dời</th><th className="px-4 py-2">Chi tiết</th>
                </tr></thead>
                <tbody>{ranking.items.map((item, idx) => (
                  <tr key={item.code} className="border-b border-[var(--border)]/60 last:border-0 hover:bg-[var(--bg-secondary)]/40">
                    <td className="px-4 py-2 cp-num">{idx + 1}</td>
                    <td className="px-4 py-2 font-mono font-bold">{item.code}</td>
                    <td className="px-4 py-2">{courseMap.get(item.code)?.name ?? item.code}</td>
                    <td className="px-4 py-2 text-right cp-num font-semibold">{item.delay_semesters > 0 ? <span className="text-red-600">+{item.delay_semesters}</span> : '0'} kỳ</td>
                    <td className="px-4 py-2 text-right cp-num">{item.shifted_count}</td>
                    <td className="px-4 py-2"><button type="button" className="cp-btn-secondary h-7 text-[11px]" onClick={() => openRankedImpact(item.code, item.impact)}>Xem mô phỏng</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}
\n        {/* Step 1: Course selector from baseline semesters */}
        <div className="cp-card p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
              <span className="cp-num w-5 h-5 rounded-full bg-[var(--cp-accent-soft)] text-[var(--accent)] inline-grid place-items-center text-[11px]">
                1
              </span>
              <span>Bấm chọn các học phần giả lập trượt từ lộ trình gốc ({baseline.total_semesters} kỳ)</span>
            </div>
            {failed.length > 0 && !impact && (
              <span className="text-[11px] text-[var(--accent)] font-medium">
                Bấm “Phân tích tác động” để xem kết quả →
              </span>
            )}
          </div>

          {failed.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap text-xs">
              <span className="text-[11px] text-[var(--text-secondary)] mr-1">Đang chọn trượt:</span>
              {failed.map((code) => (
                <button
                  key={code}
                  type="button"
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
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] p-2.5 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                    <span>Học kỳ {idx + 1}</span>
                    <span className="cp-num font-normal">{termCredits} TC</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {sem.length === 0 ? (
                      <span className="text-[11px] italic text-[var(--text-secondary)] py-1">Kỳ trống</span>
                    ) : (
                      sem.map((code) => {
                        const c = courseMap.get(code);
                        const isFailed = failedSet.has(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={isFailed}
                            onClick={() => toggleFailed(code)}
                            title={c ? `${c.code} — ${c.name} (${c.credits} TC)` : code}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 transition-colors ${
                              isFailed
                                ? 'bg-red-500/15 border-red-500/60 text-red-800 dark:text-red-200'
                                : 'bg-[var(--bg-panel)] border-[var(--border)] text-[var(--text-primary)] hover:border-red-400/60 hover:bg-red-500/5'
                            }`}
                          >
                            <span className={`font-mono font-bold text-[11px] shrink-0 ${isFailed ? 'line-through' : ''}`}>
                              {code}
                            </span>
                            <span className="truncate text-[11px] text-[var(--text-secondary)] flex-1">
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
          <div className="cp-fade-in rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>
              {impact.warning ?? 'Không thể xếp lại lộ trình với ràng buộc hiện tại.'} Hãy thử tăng số môn hoặc số tín chỉ tối đa ở tab Lập lộ trình.
            </span>
          </div>
        )}

        {impact && replanned && (
          <div className="cp-slide-up flex flex-col gap-4">
            {/* KPI Result Strip */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div
                className={`cp-card p-4 border-l-4 ${
                  impact.delay_semesters > 0
                    ? 'border-l-red-500'
                    : 'border-l-emerald-500'
                }`}
              >
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Độ trễ tốt nghiệp</span>
                  {impact.delay_semesters > 0 ? (
                    <AlertTriangle size={14} className="text-red-600 dark:text-red-400" />
                  ) : (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <div
                  className={`cp-num text-2xl font-bold mt-1 ${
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
                <div className="cp-num text-[11.5px] text-[var(--text-secondary)] mt-1">
                  Gốc {impact.baseline_semesters} kỳ → Mới {impact.new_semesters} kỳ
                </div>
              </div>

              <div className="cp-card p-4 border-l-4 border-l-slate-400 dark:border-l-slate-500">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Kỳ giữ nguyên</span>
                  <Lock size={14} className="text-[var(--text-secondary)]" />
                </div>
                <div className="cp-num text-2xl font-bold mt-1 text-[var(--text-primary)]">
                  {impact.fail_term === 1 ? 'HK 1' : `HK 1 – HK ${impact.fail_term}`}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] mt-1">
                  Các môn đã qua được giữ nguyên; chỉ xếp lại từ HK {impact.fail_term + 1}.
                </div>
              </div>

              <div className="cp-card p-4 border-l-4 border-l-amber-500">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Học phần bị dời / đổi</span>
                  <Layers size={14} className="text-amber-600 dark:text-amber-400" />
                </div>
                <div className="cp-num text-2xl font-bold mt-1 text-amber-700 dark:text-amber-400">
                  {impact.affected_courses.length} môn
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] mt-1 truncate" title={impact.failed_courses.join(', ')}>
                  Từ {impact.failed_courses.length} môn trượt: {impact.failed_courses.join(', ')}
                </div>
              </div>
            </div>

            {impact.warning && (
              <div className="notice-amber rounded-xl px-4 py-2.5 text-xs flex items-start gap-2.5">
                <Info size={15} className="shrink-0 mt-0.5" />
                <span>{impact.warning}</span>
              </div>
            )}

            {/* Affected courses table */}
            {impact.affected_courses.length > 0 && (
              <div className="cp-card overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/60 text-xs font-bold text-[var(--text-primary)]">
                  Danh sách học phần bị ảnh hưởng dây chuyền
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[11px] text-[var(--text-secondary)] bg-[var(--bg-secondary)]/25">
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
                            className="border-b border-[var(--border)]/60 last:border-b-0 hover:bg-[var(--bg-secondary)]/30"
                          >
                            <td className="py-2.5 px-4 font-mono font-bold text-[var(--text-primary)]">
                              {item.code}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--text-primary)]">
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
                            <td className="py-2.5 px-4 cp-num text-[var(--text-secondary)]">
                              {isSub ? '—' : `HK ${item.old_term}`}
                            </td>
                            <td className="py-2.5 px-4 cp-num font-semibold text-[var(--accent)]">
                              HK {item.new_term}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <span
                                className={`cp-num inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold ${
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
            <div className="cp-card p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <span className="cp-num w-5 h-5 rounded-full bg-[var(--cp-accent-soft)] text-[var(--accent)] inline-grid place-items-center text-[11px]">
                    2
                  </span>
                  <span>Lộ trình đề xuất mới ({impact.new_semesters} kỳ)</span>
                </div>
                <button
                  type="button"
                  onClick={() => onUseSchedule(impact.new_schedule)}
                  className="cp-btn-primary h-8.5"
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
                          ? 'border-[var(--border)] bg-[var(--bg-secondary)]/45 opacity-80'
                          : 'border-[var(--border)] bg-[var(--bg-primary)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1">
                          {isLockedTerm && <Lock size={10} className="text-[var(--text-secondary)]" />}
                          HK {termNum}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] px-1.5 py-px rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[var(--text-secondary)]">
                            {isLockedTerm ? 'Giữ nguyên' : 'Xếp lại'}
                          </span>
                          <span className="cp-num text-[var(--text-secondary)]">{termCredits} TC</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        {sem.length === 0 ? (
                          <span className="text-[11px] italic text-[var(--text-secondary)] py-1">Kỳ trống</span>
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
                                      : 'border-[var(--border)] bg-[var(--bg-panel)]'
                                }`}
                              >
                                <span className="font-mono font-semibold text-[11px] text-[var(--text-primary)] shrink-0">
                                  {code}
                                </span>
                                <span className="truncate text-[11px] text-[var(--text-secondary)] flex-1">
                                  {c?.name ?? ''}
                                </span>
                                {aff && (
                                  <span
                                    className={`cp-num text-[9.5px] font-mono font-semibold px-1 py-px rounded shrink-0 ${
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
