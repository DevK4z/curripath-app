import { useEffect, useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Note, Toggle } from '../components/Note';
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
import { formatDecimal, formatShortDate } from './formatters';
import { commitLimit, COURSE_LIMIT, CREDIT_LIMIT, parseLimit } from './limitInput';
import { ParetoPanel } from './ParetoPanel';
import { SemesterBoard, TraceLegend } from './SemesterBoard';
import { standardPlanTerms } from './workspaceStorage';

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

const STATUS_TEXT: Record<string, string> = {
  optimal: 'Đã chứng minh không thể ngắn hơn',
  feasible: 'Hợp lệ, chưa chứng minh là ngắn nhất',
  infeasible: 'Không có lộ trình thỏa ràng buộc',
  timeout: 'Hết thời gian tính',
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

  const isPureUnitAlgo =
    config.algorithm === 'unbounded_dp' ||
    config.algorithm === 'hu' ||
    config.algorithm === 'coffman_graham';
  const limit = isPureUnitAlgo ? null : config.maxCredits;

  const courseCount = schedule ? schedule.semesters.reduce((sum, s) => sum + s.length, 0) : 0;
  const busyTerms = schedule ? schedule.semesters.filter((s) => s.length > 0).length : 0;
  const credits = schedule?.official_comparison.total_scheduled_credits ?? 0;
  // Kế hoạch chuẩn tính từ kỳ 1, nên chỉ so được khi chưa học môn nào.
  const saved = passed.length === 0 ? (schedule?.official_comparison.saved_semesters ?? null) : null;
  const comparison =
    saved === null
      ? ''
      : saved > 0
        ? `Sớm hơn kế hoạch chuẩn ${saved} kỳ. `
        : saved === 0
          ? 'Bằng kế hoạch chuẩn. '
          : `Dài hơn kế hoạch chuẩn ${-saved} kỳ. `;
  const blankTerms = standardPlanTerms(curriculum?.courses ?? []) || 8;

  const runButton = (label: string) => (
    <button
      type="button"
      disabled={loading || !curriculum || hasCycle}
      onClick={() => void handleRun()}
      className="btn btn-main"
    >
      {loading ? 'Đang tính…' : label}
    </button>
  );

  return (
    <>
      <div className="toolbar">
        <div className="sentence">
          <span>Mỗi kỳ tối đa</span>
          <input
            type="number"
            aria-label="Tối đa môn"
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
            className="field field-num"
          />
          <span>môn và</span>
          <input
            type="number"
            aria-label="Tối đa tín chỉ"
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
            className="field field-num"
          />
          <span>tín chỉ, bắt đầu từ</span>
          <select
            aria-label="Kỳ bắt đầu"
            disabled={isPureUnitAlgo}
            value={config.startParity}
            onChange={(e) => onConfigChange({ ...config, startParity: e.target.value as TermParity })}
            className="field"
          >
            <option value="odd">kỳ lẻ</option>
            <option value="even">kỳ chẵn</option>
          </select>
        </div>

        <Toggle
          disabled={isPureUnitAlgo}
          pressed={config.useParity}
          onToggle={() => onConfigChange({ ...config, useParity: !config.useParity })}
          title="Chỉ xếp môn vào đúng kỳ lẻ hoặc kỳ chẵn có mở lớp"
        >
          Đúng kỳ mở lớp
        </Toggle>
        <Toggle
          disabled={isPureUnitAlgo}
          pressed={config.useCoreqs}
          onToggle={() => onConfigChange({ ...config, useCoreqs: !config.useCoreqs })}
          title="Môn song hành phải học cùng kỳ hoặc trước đó"
        >
          Song hành
        </Toggle>

        <div className="sentence ml-auto">
          <select
            aria-label="Cách tính"
            value={config.algorithm}
            onChange={(e) => onConfigChange({ ...config, algorithm: e.target.value as ScheduleAlgorithm })}
            className="field w-56"
          >
            <optgroup label="Xét đủ ràng buộc">
              <option value="list_heuristic">Nhanh, theo đường găng</option>
              <option value="branch_and_bound">Ngắn nhất, Branch &amp; Bound</option>
            </optgroup>
            <optgroup label="Lý thuyết, chỉ xét số môn">
              <option value="unbounded_dp">Không giới hạn số môn (DP)</option>
              <option value="coffman_graham">Coffman–Graham (tối ưu khi k = 2)</option>
              <option value="hu">Thuật toán Hu (rừng cây)</option>
            </optgroup>
          </select>
          {runButton('Tối ưu lộ trình')}
          <button
            type="button"
            disabled={exporting || !schedule || schedule.semesters.length === 0}
            onClick={() => void handleExportPdf()}
            className="btn"
          >
            {exporting ? 'Đang xuất…' : 'Xuất PDF'}
          </button>
        </div>
      </div>

      <div className="page">
        {isPureUnitAlgo && (
          <Note>
            Cách tính này chỉ xét môn tiên quyết và số môn mỗi kỳ, bỏ qua tín chỉ, kỳ mở lớp và song hành.
          </Note>
        )}
        {error && <Note kind="error" onClose={() => setError(null)} closeLabel="Đóng lỗi">{error}</Note>}
        {notice && <Note onClose={() => setNotice(null)}>{notice}</Note>}
        {stale && (
          <Note
            kind="warn"
            action={
              <button type="button" disabled={loading} onClick={() => void handleRun()} className="btn btn-small">
                Xếp lại
              </button>
            }
          >
            Bảng điểm hoặc ràng buộc đã thay đổi. Lộ trình bên dưới là bản tính trước đó.
          </Note>
        )}
        {schedule?.warning && <Note kind="warn">{schedule.warning}</Note>}

        {forcedCourses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Môn ưu tiên từ Gợi ý nghề nghiệp:</span>
            {forcedCourses.map((code) => (
              <span key={code} className="chip !bg-[var(--pre-tint)] !border-[var(--pre)]">
                <span className="code">{code}</span>
                <span>{courseMap.get(code)?.name}</span>
                <button type="button" onClick={() => onRemoveForced(code)} aria-label={`Bỏ ${code}`}>
                  <X size={14} />
                </button>
              </span>
            ))}
            {onClearForced && forcedCourses.length > 1 && (
              <button type="button" onClick={onClearForced} className="link ml-1">Bỏ tất cả</button>
            )}
          </div>
        )}

        {!schedule ? (
          <>
            <div>
              <h2 className="headline">Chưa có lộ trình</h2>
              <p className="muted prose mt-1 mb-4">
                {hasCycle ? (
                  <span className="text-[var(--red)]">
                    CTĐT đang có chu trình tiên quyết nên chưa xếp được lịch. Hãy sửa tệp rồi tải lại ở thẻ CTĐT &amp; Hasse.
                  </span>
                ) : (
                  'Đặt giới hạn mỗi kỳ ở trên, rồi để CurriPath chia các môn còn lại vào từng cột. Mỗi ô kẻ là một tín chỉ.'
                )}
              </p>
              {runButton('Xếp lịch ngay')}
            </div>
            <div className="max-sm:hidden">
              <SemesterBoard
                blank
                semesters={Array.from({ length: blankTerms }, () => [])}
                courses={courseMap}
                loads={[]}
                limit={limit}
                startParity={config.startParity}
              />
            </div>
          </>
        ) : schedule.semesters.length === 0 ? (
          <div>
            <h2 className="headline">
              {schedule.status === 'optimal' ? 'Bạn đã học xong chương trình' : 'Không có lộ trình nào thỏa ràng buộc'}
            </h2>
            <p className="muted prose mt-1">
              {schedule.status === 'optimal'
                ? 'Theo bảng điểm hiện tại, không còn môn nào phải xếp lịch.'
                : `${reasonText(schedule.stop_reason)}. Hãy tăng số môn hoặc số tín chỉ tối đa, hoặc tạm bỏ “Đúng kỳ mở lớp”.`}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
              <div className="min-w-0">
                <h2 className="headline">
                  Tốt nghiệp sau {schedule.total_semesters} kỳ{passed.length > 0 && ' nữa'}
                </h2>
                <p className="mt-1 num">
                  {comparison}
                  {courseCount} học phần, {credits} tín chỉ, trung bình {formatDecimal(credits / Math.max(1, busyTerms), 1)} mỗi kỳ.
                </p>
                <p className="small muted flex flex-wrap gap-x-3">
                  <span>
                    {STATUS_TEXT[schedule.status] ?? STATUS_TEXT.feasible} ({reasonText(schedule.stop_reason)})
                  </span>
                  <button type="button" aria-expanded={showTech} onClick={() => setShowTech((v) => !v)} className="link">
                    Chi tiết
                  </button>
                </p>
                {showTech && (
                  <p className="small num flex flex-wrap gap-x-5">
                    <span>LB: {schedule.lb || '—'}</span>
                    <span>UB: {schedule.ub ?? '—'}</span>
                    <span>Gap: {schedule.gap != null ? `${(schedule.gap * 100).toFixed(1)}%` : '—'}</span>
                    <span>Nút B&amp;B: {schedule.nodes_explored}</span>
                    <span>Thời gian: {formatDecimal(schedule.runtime_ms, 1)} ms</span>
                  </p>
                )}
              </div>
              <form
                className="sentence"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSavePlan();
                }}
              >
                {user && (
                  <input
                    type="text"
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="Tên lộ trình"
                    aria-label="Tên lộ trình để lưu"
                    className="field w-56"
                  />
                )}
                <button type="submit" disabled={saving} className="btn">
                  {saving ? 'Đang lưu…' : user ? 'Lưu lộ trình' : 'Đăng nhập để lưu'}
                </button>
              </form>
            </div>

            <div className="flex flex-col gap-3">
              <SemesterBoard
                semesters={schedule.semesters}
                courses={courseMap}
                loads={schedule.official_comparison.per_term_credits}
                limit={limit}
                startParity={scheduledStartParity}
                mark={(code) => (forcedSet.has(code) ? 'chosen' : undefined)}
              />
              <TraceLegend />
            </div>

            {curriculum && !isPureUnitAlgo && !hasCycle && (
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
        )}

        {user && savedPlans.length > 0 && (
          <section className="section" aria-labelledby="saved-title">
            <h2 id="saved-title" className="title mb-2">Lộ trình đã lưu</h2>
            <div className="overflow-x-auto">
              <table className="table num">
                <thead>
                  <tr>
                    <th scope="col">Tên</th>
                    <th scope="col">Chương trình</th>
                    <th scope="col">Số kỳ</th>
                    <th scope="col">Đã học</th>
                    <th scope="col">Ngày lưu</th>
                    <th scope="col"><span className="sr-only">Thao tác</span></th>
                  </tr>
                </thead>
                <tbody>
                  {savedPlans.map((p) => (
                    <tr key={p.id}>
                      <td className="font-semibold">{p.title}</td>
                      <td>{p.custom_name || p.curriculum_id}</td>
                      <td>{p.semesters.length}</td>
                      <td>{p.passed_courses.length} môn</td>
                      <td>{formatShortDate(p.created_at)}</td>
                      <td>
                        <span className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => onLoadPlan(p)}
                            className="btn btn-small"
                            title="Khôi phục bảng điểm và lộ trình này"
                          >
                            Mở lại
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePlan(p.id)}
                            className="icon-btn"
                            title="Xóa lộ trình"
                            aria-label={`Xóa ${p.title}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
