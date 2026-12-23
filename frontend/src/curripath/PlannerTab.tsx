import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookmarkCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileDown,
  Info,
  Layers,
  Loader2,
  Play,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type SavedPlan,
  type ScheduleAlgorithm,
  type ScheduleResponse,
  type TermParity,
  type UserInfo,
} from './client';
import { formatShortDate } from './formatters';
import { commitLimit, COURSE_LIMIT, CREDIT_LIMIT, parseLimit } from './limitInput';
import { ParetoPanel } from './ParetoPanel';

export interface PlannerConfig {
  algorithm: ScheduleAlgorithm;
  maxCourses: number;
  maxCredits: number;
  startParity: TermParity;
  useParity: boolean;
  useCoreqs: boolean;
}

interface PlannerTabProps {
  curriculum: CurriculumDetail | null;
  passed: string[];
  forcedCourses: string[];
  config: PlannerConfig;
  schedule: ScheduleResponse | null;
  scheduledStartParity: TermParity;
  stale: boolean;
  hasCycle: boolean;
  user: UserInfo | null;
  savedPlans: SavedPlan[];
  onConfigChange: (next: PlannerConfig) => void;
  onRemoveForced: (code: string) => void;
  onClearForced?: () => void;
  onScheduleComputed: (res: ScheduleResponse, configUsed: PlannerConfig) => void;
  onLoadPlan: (plan: SavedPlan) => void;
  onPlansChanged: () => void;
  onOpenAuth: () => void;
}

const STATUS_LABELS: Record<string, { text: string; cls: string }> = {
  optimal: {
    text: 'Tối ưu',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  },
  feasible: {
    text: 'Khả thi',
    cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35',
  },
  infeasible: {
    text: 'Không có nghiệm',
    cls: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/35',
  },
  timeout: {
    text: 'Hết thời gian',
    cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
  },
};

const STOP_REASONS: Record<string, string> = {
  exact_longest_path_dp: 'Quy hoạch động đường dài nhất',
  longest_path_list_heuristic: 'Heuristic đường dài nhất',
  unbounded_exact_shortcut: 'Không giới hạn số môn (nghiệm chính xác)',
  k1_exact_topo: 'Mỗi kỳ một môn (thứ tự tô pô)',
  coffman_graham_k2_exact: 'Coffman–Graham tối ưu với k = 2',
  coffman_graham_k2_optimal: 'Coffman–Graham tối ưu với k = 2',
  coffman_graham_heuristic: 'Coffman–Graham (gần đúng khi k > 2)',
  hu_forest_exact: 'Thuật toán Hu trên rừng',
  hu_intree_optimal: 'Thuật toán Hu trên rừng in-tree',
  hu_outtree_reversed_optimal: 'Thuật toán Hu trên rừng out-tree',
  pareto_local_search: 'Cân bằng tín chỉ giữa các kỳ (tìm kiếm cục bộ)',
  no_remaining_courses: 'Không còn môn nào cần học',
  root_lb_equals_ub: 'Đạt cận dưới tối ưu',
  global_lb_equals_ub: 'Đạt cận dưới tối ưu',
  global_lb_proved_optimal: 'Đạt cận dưới tối ưu',
  exact_bnb_optimal: 'Đã chứng minh tối ưu toàn cục',
  exact_bnb_proved_ub_optimal: 'Đã chứng minh tối ưu toàn cục',
  exact_simultaneous_electives_optimal: 'Đã tối ưu đồng thời cả môn tự chọn',
  time_limit_reached: 'Hết thời gian tính, hiển thị phương án tốt nhất tìm được',
  time_limit_or_combo_budget_reached: 'Hết thời gian tính, hiển thị phương án tốt nhất tìm được',
  time_limit_no_incumbent: 'Hết thời gian mà chưa tìm được lộ trình phù hợp',
  time_limit_or_combo_budget_no_incumbent: 'Hết thời gian mà chưa tìm được lộ trình phù hợp',
};
const reasonText = (reason: string) => STOP_REASONS[reason] ?? reason;

export function PlannerTab({
  curriculum,
  passed,
  forcedCourses,
  config,
  schedule,
  scheduledStartParity,
  stale,
  hasCycle,
  user,
  savedPlans,
  onConfigChange,
  onRemoveForced,
  onClearForced,
  onScheduleComputed,
  onLoadPlan,
  onPlansChanged,
  onOpenAuth,
}: PlannerTabProps) {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [planTitle, setPlanTitle] = useState('');
  const [showTech, setShowTech] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Nội dung đang gõ của hai ô giới hạn; `config` chỉ nhận giá trị hợp lệ.
  const [maxCoursesDraft, setMaxCoursesDraft] = useState(String(config.maxCourses));
  const [maxCreditsDraft, setMaxCreditsDraft] = useState(String(config.maxCredits));
  useEffect(() => {
    setMaxCoursesDraft((d) => (parseLimit(d, COURSE_LIMIT) === config.maxCourses ? d : String(config.maxCourses)));
  }, [config.maxCourses]);
  useEffect(() => {
    setMaxCreditsDraft((d) => (parseLimit(d, CREDIT_LIMIT) === config.maxCredits ? d : String(config.maxCredits)));
  }, [config.maxCredits]);

  /** Chốt hai ô giới hạn (khi rời ô hoặc trước khi chạy) và trả về cấu hình chắc chắn hợp lệ. */
  function commitLimits(): PlannerConfig {
    const next = {
      ...config,
      maxCourses: commitLimit(maxCoursesDraft, config.maxCourses, COURSE_LIMIT),
      maxCredits: commitLimit(maxCreditsDraft, config.maxCredits, CREDIT_LIMIT),
    };
    setMaxCoursesDraft(String(next.maxCourses));
    setMaxCreditsDraft(String(next.maxCredits));
    if (next.maxCourses === config.maxCourses && next.maxCredits === config.maxCredits) return config;
    onConfigChange(next);
    return next;
  }

  const courseMap = useMemo(
    () => new Map((curriculum?.courses ?? []).map((c) => [c.code, c])),
    [curriculum?.courses],
  );
  const forcedSet = useMemo(() => new Set(forcedCourses), [forcedCourses]);

  async function handleRun() {
    if (!curriculum) return;
    const used = commitLimits();
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.schedule(curriculum.id, {
        algorithm: used.algorithm,
        max_courses: used.maxCourses,
        max_credits: used.maxCredits,
        start_term_parity: used.startParity,
        use_parity: used.useParity,
        use_coreqs: used.useCoreqs,
        forced_courses: forcedCourses,
        passed,
        time_limit_s: 5.0,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      onScheduleComputed(res, used);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleExportPdf() {
    if (!curriculum || !schedule || schedule.semesters.length === 0) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await apiClient.exportPdf({
        title: `Lộ trình học tập — ${curriculum.name}`,
        curriculum_id: curriculum.id,
        semesters: schedule.semesters,
        passed,
        algorithm: schedule.algorithm,
        student_name: user?.username ?? '',
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `curripath-${curriculum.id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Đã tải xuống tệp PDF lộ trình học tập.');
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setExporting(false);
    }
  }

  async function handleSavePlan() {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!curriculum || !schedule) return;
    setSaving(true);
    setError(null);
    try {
      const title = planTitle.trim() || `${curriculum.name} (${schedule.total_semesters} kỳ)`;
      await apiClient.savePlan({
        title,
        curriculum_id: curriculum.id,
        passed_courses: passed,
        semesters: schedule.semesters,
        notes: `Thuật toán: ${schedule.algorithm}`,
        start_term_parity: scheduledStartParity,
        algorithm: schedule.algorithm,
        ...(curriculum.id === 'custom' && {
          custom_csv: curriculum.csv_content ?? null,
          custom_name: curriculum.name,
          custom_institution: curriculum.institution,
        }),
      });
      setPlanTitle('');
      setNotice(`Đã lưu lộ trình “${title}”.`);
      onPlansChanged();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePlan(id: number) {
    if (!window.confirm('Xóa lộ trình đã lưu này?')) return;
    try {
      await apiClient.deletePlan(id);
      onPlansChanged();
    } catch (err) {
      setError(formatApiError(err));
    }
  }

  const badge = schedule ? (STATUS_LABELS[schedule.status] ?? STATUS_LABELS.feasible) : null;
  const isPureUnitAlgo =
    config.algorithm === 'unbounded_dp' ||
    config.algorithm === 'hu' ||
    config.algorithm === 'coffman_graham';

  const totalScheduledCourses = schedule
    ? schedule.semesters.reduce((sum, s) => sum + s.length, 0)
    : 0;
  const nonEmptyTerms = schedule ? schedule.semesters.filter((s) => s.length > 0).length : 0;
  const avgCredits =
    schedule && nonEmptyTerms > 0
      ? (schedule.official_comparison.total_scheduled_credits / nonEmptyTerms).toFixed(1)
      : '0';
  const totalYears = schedule ? Math.ceil(schedule.total_semesters / 2) : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Constraints Toolbar */}
      <div className="shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span className="text-[var(--text-secondary)] font-medium">Chế độ</span>
          <select
            value={config.algorithm}
            onChange={(e) =>
              onConfigChange({ ...config, algorithm: e.target.value as ScheduleAlgorithm })
            }
            className="cp-select h-8 text-xs font-medium"
          >
            <optgroup label="Khuyên dùng (đủ ràng buộc)">
              <option value="list_heuristic">Nhanh — Heuristic (Đường găng)</option>
              <option value="branch_and_bound">Tối ưu nhất — Branch &amp; Bound</option>
            </optgroup>
            <optgroup label="Thuật toán lý thuyết (chỉ xét số môn)">
              <option value="unbounded_dp">Không giới hạn (Unbounded DP)</option>
              <option value="coffman_graham">Coffman–Graham (Tối ưu k = 2)</option>
              <option value="hu">Thuật toán Hu (Rừng cây)</option>
            </optgroup>
          </select>
        </label>

        <span className="h-5 w-px bg-[var(--border)] hidden md:block" aria-hidden="true" />

        <div className="flex flex-wrap items-center gap-2.5">
          <label
            className={`flex items-center gap-1.5 ${config.algorithm === 'unbounded_dp' ? 'opacity-45' : ''}`}
            title={config.algorithm === 'unbounded_dp' ? 'Chế độ này không giới hạn số môn mỗi kỳ' : 'Số học phần tối đa trong một học kỳ'}
          >
            <span className="text-[var(--text-secondary)]">Tối đa môn</span>
            <input
              type="number"
              min={COURSE_LIMIT.min}
              max={COURSE_LIMIT.max}
              disabled={config.algorithm === 'unbounded_dp'}
              value={maxCoursesDraft}
              onChange={(e) => {
                setMaxCoursesDraft(e.target.value);
                const value = parseLimit(e.target.value, COURSE_LIMIT);
                if (value !== null) onConfigChange({ ...config, maxCourses: value });
              }}
              onBlur={() => void commitLimits()}
              className="cp-input cp-num w-14 h-8 px-2 text-center font-medium"
            />
          </label>

          <label
            className={`flex items-center gap-1.5 ${isPureUnitAlgo ? 'opacity-45' : ''}`}
            title={isPureUnitAlgo ? 'Thuật toán lý thuyết không xét giới hạn tín chỉ' : 'Số tín chỉ tối đa trong một học kỳ'}
          >
            <span className="text-[var(--text-secondary)]">Tối đa TC</span>
            <input
              type="number"
              min={CREDIT_LIMIT.min}
              max={CREDIT_LIMIT.max}
              disabled={isPureUnitAlgo}
              value={maxCreditsDraft}
              onChange={(e) => {
                setMaxCreditsDraft(e.target.value);
                const value = parseLimit(e.target.value, CREDIT_LIMIT);
                if (value !== null) onConfigChange({ ...config, maxCredits: value });
              }}
              onBlur={() => void commitLimits()}
              className="cp-input cp-num w-14 h-8 px-2 text-center font-medium"
            />
          </label>

          <label className={`flex items-center gap-1.5 ${isPureUnitAlgo ? 'opacity-45' : ''}`}>
            <span className="text-[var(--text-secondary)]">Bắt đầu</span>
            <select
              disabled={isPureUnitAlgo}
              value={config.startParity}
              onChange={(e) =>
                onConfigChange({ ...config, startParity: e.target.value as TermParity })
              }
              className="cp-select h-8 text-xs"
            >
              <option value="odd">Kỳ lẻ (HK1)</option>
              <option value="even">Kỳ chẵn (HK2)</option>
            </select>
          </label>

          <button
            type="button"
            disabled={isPureUnitAlgo}
            aria-pressed={config.useParity}
            onClick={() => onConfigChange({ ...config, useParity: !config.useParity })}
            className="cp-btn-secondary h-8 text-[11.5px]"
            title="Chỉ xếp môn vào đúng kỳ lẻ hoặc kỳ chẵn được mở lớp"
          >
            {config.useParity && <CheckCircle2 size={12} />}
            <span>Chẵn/lẻ</span>
          </button>

          <button
            type="button"
            disabled={isPureUnitAlgo}
            aria-pressed={config.useCoreqs}
            onClick={() => onConfigChange({ ...config, useCoreqs: !config.useCoreqs })}
            className="cp-btn-secondary h-8 text-[11.5px]"
            title="Xếp các môn song hành trong cùng học kỳ (hoặc sau)"
          >
            {config.useCoreqs && <CheckCircle2 size={12} />}
            <span>Song hành</span>
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={loading || !curriculum || hasCycle}
            onClick={() => void handleRun()}
            className="cp-btn-primary h-8.5 px-4"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
            <span>{loading ? 'Đang tối ưu...' : 'Tối ưu lộ trình'}</span>
          </button>
          <button
            type="button"
            disabled={exporting || !schedule || schedule.semesters.length === 0}
            onClick={() => void handleExportPdf()}
            className="cp-btn-secondary h-8.5"
          >
            <FileDown size={14} />
            <span className="hidden sm:inline">{exporting ? 'Đang xuất...' : 'Xuất PDF'}</span>
          </button>
        </div>
      </div>

      {isPureUnitAlgo && (
        <div className="shrink-0 px-4 py-1.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/60 text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
          <Info size={12} className="text-[var(--accent)] shrink-0" />
          <span>Thuật toán lý thuyết đang bật: chỉ xét quan hệ tiên quyết và số môn tối đa mỗi kỳ (bỏ qua tín chỉ, chẵn/lẻ và song hành).</span>
        </div>
      )}

      {/* Forced electives from CareerTab */}
      {forcedCourses.length > 0 && (
        <div className="shrink-0 px-4 py-2 border-b border-[var(--cp-accent-border)] bg-[var(--cp-accent-soft)] flex items-center gap-2 flex-wrap text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
            <Sparkles size={13} />
            Môn ưu tiên từ Gợi ý nghề nghiệp:
          </span>
          {forcedCourses.map((code) => (
            <span
              key={code}
              title={courseMap.get(code)?.name ?? code}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[var(--cp-accent-border)] bg-[var(--bg-panel)] font-mono text-[11px] font-medium text-[var(--text-primary)]"
            >
              <span>{code}</span>
              <button
                type="button"
                onClick={() => onRemoveForced(code)}
                className="text-[var(--text-secondary)] hover:text-red-600 dark:hover:text-red-400"
                aria-label={`Bỏ ${code}`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          {onClearForced && forcedCourses.length > 1 && (
            <button
              type="button"
              onClick={onClearForced}
              className="ml-auto text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2"
            >
              Bỏ tất cả
            </button>
          )}
        </div>
      )}

      {/* Main scrollable content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [&>*]:shrink-0">
        {error && (
          <div className="cp-fade-in rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5">
            <AlertCircle size={15} className="shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Đóng lỗi">
              <X size={14} />
            </button>
          </div>
        )}
        {notice && (
          <div className="cp-fade-in rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2.5">
            <CheckCircle2 size={15} className="shrink-0" />
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Đóng thông báo">
              <X size={14} />
            </button>
          </div>
        )}

        {stale && (
          <div role="status" className="cp-fade-in notice-amber rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center gap-3">
            <Info size={15} className="shrink-0" />
            <span className="flex-1 min-w-[200px]">
              Bảng điểm hoặc ràng buộc đã thay đổi. Lộ trình bên dưới là bản tính trước đó.
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleRun()}
              className="notice-action h-7.5 px-3 rounded-lg font-semibold text-xs"
            >
              Xếp lại ngay
            </button>
          </div>
        )}

        {schedule?.warning && (
          <div className="notice-amber rounded-xl px-4 py-2.5 text-xs flex items-start gap-2.5">
            <Info size={15} className="shrink-0 mt-0.5" />
            <span>{schedule.warning}</span>
          </div>
        )}

        {schedule ? (
          <>
            {/* 3 Balanced KPI Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Total duration */}
              <div className="cp-card p-4 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Thời gian hoàn thành dự kiến</span>
                  <CalendarClock size={14} className="text-[var(--accent)]" />
                </div>
                <div className="flex items-baseline gap-2 mt-1 flex-wrap">
                  <span className="cp-num text-2xl font-bold text-[var(--text-primary)]">
                    {schedule.total_semesters} kỳ
                  </span>
                  {schedule.official_comparison.official_semesters != null && (
                    <span className="cp-num text-xs text-[var(--text-secondary)]">
                      / Chuẩn {schedule.official_comparison.official_semesters} kỳ
                    </span>
                  )}
                  {schedule.official_comparison.saved_semesters != null &&
                    schedule.official_comparison.saved_semesters > 0 && (
                      <span className="cp-num inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        −{schedule.official_comparison.saved_semesters} kỳ
                      </span>
                    )}
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] cp-num">
                  {totalYears > 0 ? `Tương đương ~${totalYears} năm học` : 'Đã hoàn tất toàn bộ'}
                </div>
              </div>

              {/* Workload */}
              <div className="cp-card p-4 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Khối lượng cần xếp lịch</span>
                  <Layers size={14} className="text-blue-600 dark:text-blue-400" />
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="cp-num text-2xl font-bold text-[var(--text-primary)]">
                    {schedule.official_comparison.total_scheduled_credits} TC
                  </span>
                  <span className="cp-num text-xs text-[var(--text-secondary)]">
                    · {totalScheduledCourses} học phần
                  </span>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] cp-num">
                  Trung bình {avgCredits} TC/kỳ · Đã tích lũy {passed.length} môn
                </div>
              </div>

              {/* Quality / Technical details */}
              <div className="cp-card p-4 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                  <span>Chất lượng lời giải</span>
                  <Clock size={14} className="text-emerald-600 dark:text-emerald-400" />
                </div>
                <div className="flex items-center justify-between gap-2 mt-1 flex-wrap">
                  <div className="flex items-center gap-2">
                    {badge && (
                      <span className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold ${badge.cls}`}>
                        {badge.text}
                      </span>
                    )}
                    <span className="cp-num text-xs font-mono text-[var(--text-secondary)]">
                      {schedule.runtime_ms.toFixed(1)} ms
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTech((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                  >
                    <span>Chi tiết</span>
                    {showTech ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] truncate" title={reasonText(schedule.stop_reason)}>
                  {reasonText(schedule.stop_reason)}
                </div>
                {showTech && (
                  <div className="mt-1.5 pt-1.5 border-t border-[var(--border)] flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono text-[var(--text-secondary)] cp-num">
                    <span>LB: {schedule.lb || '—'}</span>
                    <span>UB: {schedule.ub ?? '—'}</span>
                    <span>Gap: {schedule.gap != null ? `${(schedule.gap * 100).toFixed(1)}%` : '—'}</span>
                    <span>Nút B&amp;B: {schedule.nodes_explored}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Section heading + Save bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-baseline gap-2">
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Chi tiết lộ trình theo học kỳ
                </h2>
                {totalYears > 0 && (
                  <span className="cp-num text-xs text-[var(--text-secondary)]">
                    (Năm 1 – Năm {totalYears})
                  </span>
                )}
              </div>
              {schedule.semesters.length > 0 && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="Đặt tên để lưu lộ trình..."
                    className="cp-input h-8 text-xs w-48 sm:w-56"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSavePlan()}
                    className="cp-btn-secondary h-8"
                  >
                    <Save size={13} />
                    <span>{saving ? 'Đang lưu...' : user ? 'Lưu lộ trình' : 'Đăng nhập để lưu'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Semester grid / Empty / Infeasible */}
            {schedule.semesters.length === 0 && schedule.status !== 'optimal' ? (
              <div className="cp-card p-8 text-center flex flex-col items-center gap-2">
                <div className="w-11 h-11 rounded-xl bg-red-500/12 text-red-600 dark:text-red-400 grid place-items-center">
                  <AlertCircle size={22} />
                </div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  Không tìm thấy lộ trình thỏa mãn ràng buộc
                </h3>
                <p className="text-xs text-[var(--text-secondary)] max-w-md">
                  {reasonText(schedule.stop_reason)}. Hãy thử tăng số môn tối đa, số tín chỉ tối đa hoặc tạm tắt ràng buộc chẵn/lẻ.
                </p>
              </div>
            ) : schedule.semesters.length === 0 && schedule.status === 'optimal' ? (
              <div className="cp-card p-10 text-center flex flex-col items-center gap-2.5">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 grid place-items-center">
                  <Award size={26} />
                </div>
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Chúc mừng! Bạn đã hoàn thành toàn bộ học phần
                </h3>
                <p className="text-xs text-[var(--text-secondary)] max-w-md">
                  Không còn môn học nào cần xếp lịch cho chương trình đào tạo này dựa trên bảng điểm hiện tại.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
                {schedule.semesters.map((sem, idx) => {
                  const termNum = idx + 1;
                  const yearNum = Math.ceil(termNum / 2);
                  const termInYear = ((termNum - 1) % 2) + 1;
                  const termParity =
                    termNum % 2 === 1
                      ? scheduledStartParity
                      : scheduledStartParity === 'odd'
                        ? 'even'
                        : 'odd';
                  const termCredits = schedule.official_comparison.per_term_credits[idx] ?? 0;
                  const loadRatio =
                    !isPureUnitAlgo && config.maxCredits > 0
                      ? Math.min(100, Math.round((termCredits / config.maxCredits) * 100))
                      : 0;
                  const isHeavy = !isPureUnitAlgo && config.maxCredits > 0 && termCredits / config.maxCredits >= 0.9;

                  return (
                    <div key={termNum} className="cp-card flex flex-col overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-[var(--bg-secondary)]/65 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-xs text-[var(--text-primary)] whitespace-nowrap">
                            HK {termNum}
                          </span>
                          <span className="text-[10.5px] text-[var(--text-secondary)] whitespace-nowrap">
                            Năm {yearNum}.{termInYear}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-panel)] border border-[var(--border)] text-[var(--text-secondary)] whitespace-nowrap">
                            {termParity === 'odd' ? 'Lẻ' : 'Chẵn'}
                          </span>
                        </div>
                        <span className="cp-num text-xs font-bold text-[var(--accent)] whitespace-nowrap">
                          {termCredits} TC
                          <span className="font-normal text-[var(--text-secondary)]"> · {sem.length}</span>
                        </span>
                      </div>

                      {/* Credit utilization strip */}
                      <div className="h-1 w-full bg-[var(--border)]/60 overflow-hidden" aria-hidden="true">
                        {!isPureUnitAlgo && (
                          <div
                            className={`h-full transition-all duration-300 ${
                              isHeavy ? 'bg-amber-500' : 'bg-[var(--accent)]'
                            }`}
                            style={{ width: `${loadRatio}%` }}
                          />
                        )}
                      </div>

                      <div className="p-2.5 flex flex-col gap-1.5 flex-1">
                        {sem.length === 0 ? (
                          <div className="flex-1 flex items-center justify-center text-xs italic text-[var(--text-secondary)] py-6 text-center px-2">
                            Kỳ trống — chờ mở lớp đúng kỳ chẵn/lẻ
                          </div>
                        ) : (
                          sem.map((code) => {
                            const c = courseMap.get(code);
                            const isForced = forcedSet.has(code);
                            return (
                              <div
                                key={code}
                                title={c ? `${c.code} — ${c.name} (${c.credits} TC)` : code}
                                className={`rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                                  isForced
                                    ? 'border-[var(--cp-accent-border)] bg-[var(--cp-accent-soft)]'
                                    : c?.elective_group
                                      ? 'border-dashed border-[var(--border)] bg-[var(--bg-primary)]'
                                      : 'border-[var(--border)] bg-[var(--bg-primary)]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1 min-w-0">
                                    {isForced && (
                                      <Sparkles
                                        size={11}
                                        className="text-[var(--accent)] shrink-0"
                                        aria-label="Môn ưu tiên nghề nghiệp"
                                      />
                                    )}
                                    <span className="font-mono font-bold text-[11px] text-[var(--text-primary)]">
                                      {code}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {c?.elective_group && (
                                      <span className="text-[9.5px] px-1.5 py-px rounded bg-[var(--cp-accent-soft)] text-[var(--accent)] font-medium">
                                        {c.elective_group}
                                      </span>
                                    )}
                                    <span className="cp-num text-[11px] font-medium text-[var(--text-secondary)]">
                                      {c?.credits ?? 0} TC
                                    </span>
                                  </div>
                                </div>
                                <div className="text-[11.5px] text-[var(--text-secondary)] leading-snug mt-0.5 line-clamp-2">
                                  {c?.name ?? code}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {curriculum && schedule.semesters.length > 0 && !isPureUnitAlgo && !hasCycle && (
              <ParetoPanel
                curriculum={curriculum}
                passed={passed}
                forcedCourses={forcedCourses}
                config={config}
                applied={stale ? null : schedule}
                commitConfig={commitLimits}
                onApply={onScheduleComputed}
              />
            )}
          </>
        ) : (
          <div className="cp-card empty-workspace min-h-[340px]">
            <div className="empty-icon">
              <CalendarClock size={28} />
            </div>
            <h3>Sẵn sàng lập lộ trình học tập</h3>
            <p>
              {curriculum ? (
                <>
                  Đang mở <b>{curriculum.name}</b> ({passed.length}/{curriculum.courses.length} môn đã học).
                  Điều chỉnh giới hạn môn, tín chỉ phía trên rồi bấm <b>Tối ưu lộ trình</b>.
                </>
              ) : (
                'Chọn chương trình đào tạo và thiết lập giới hạn môn, tín chỉ để bắt đầu.'
              )}
            </p>
            {hasCycle && (
              <p className="text-red-600 dark:text-red-400 font-medium">
                CTĐT đang có chu trình tiên quyết nên chưa xếp được lịch. Hãy kiểm tra lại ở tab CTĐT &amp; Hasse.
              </p>
            )}
            <button
              type="button"
              disabled={loading || !curriculum || hasCycle}
              onClick={() => void handleRun()}
              className="cp-btn-primary h-10 px-5 text-sm mt-1"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <Play size={14} />}
              <span>{loading ? 'Đang tối ưu...' : 'Chạy tối ưu ngay'}</span>
            </button>
          </div>
        )}

        {/* Saved personal plans */}
        {user && savedPlans.length > 0 && (
          <div className="cp-card p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                <BookmarkCheck size={15} className="text-emerald-600 dark:text-emerald-400" />
                <span>Lộ trình đã lưu của {user.username}</span>
                <span className="cp-num px-1.5 py-0.5 rounded-full text-[10.5px] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                  {savedPlans.length}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {savedPlans.map((p) => {
                const dateStr = formatShortDate(p.created_at);
                return (
                  <div
                    key={p.id}
                    className="cp-card-interactive rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate" title={p.title}>
                        {p.title}
                      </div>
                      <div className="cp-num text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                        {p.custom_name || p.curriculum_id} · {p.semesters.length} kỳ · {p.passed_courses.length} đã học
                        {dateStr ? ` · ${dateStr}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onLoadPlan(p)}
                        className="cp-btn-secondary h-7.5 px-2.5 text-[11px]"
                        title="Khôi phục bảng điểm và lộ trình này"
                      >
                        Mở lại
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePlan(p.id)}
                        className="w-7.5 h-7.5 rounded-lg grid place-items-center text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors"
                        title="Xóa lộ trình"
                        aria-label={`Xóa ${p.title}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
