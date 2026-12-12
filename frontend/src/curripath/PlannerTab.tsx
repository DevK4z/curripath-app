import { useState } from 'react';
import {
  BookmarkCheck,
  CalendarClock,
  FileDown,
  Gauge,
  Play,
  Save,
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
  onScheduleComputed: (res: ScheduleResponse, configUsed: PlannerConfig) => void;
  onLoadPlan: (plan: SavedPlan) => void;
  onPlansChanged: () => void;
  onOpenAuth: () => void;
}

const STATUS_LABELS: Record<string, { text: string; cls: string }> = {
  optimal: { text: 'Tối ưu (Optimal)', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40' },
  feasible: { text: 'Khả thi (Feasible)', cls: 'bg-blue-500/15 text-blue-400 border-blue-500/40' },
  infeasible: { text: 'Vô nghiệm (Infeasible)', cls: 'bg-red-500/15 text-red-400 border-red-500/40' },
  timeout: { text: 'Hết thời gian', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/40' },
};

const STOP_REASONS: Record<string, string> = {
  exact_longest_path_dp: 'Quy hoạch động đường dài nhất',
  longest_path_list_heuristic: 'Heuristic đường dài nhất',
  unbounded_exact_shortcut: 'Không giới hạn số môn: nghiệm chính xác',
  k1_exact_topo: 'Mỗi kỳ một môn: thứ tự tô pô',
  coffman_graham_k2_exact: 'Coffman–Graham tối ưu với k = 2',
  coffman_graham_k2_optimal: 'Coffman–Graham tối ưu với k = 2',
  coffman_graham_heuristic: 'Coffman–Graham (gần đúng khi k > 2)',
  hu_forest_exact: 'Thuật toán Hu trên rừng',
  hu_intree_optimal: 'Thuật toán Hu trên rừng in-tree',
  hu_outtree_reversed_optimal: 'Thuật toán Hu trên rừng out-tree (đảo chiều)',
  no_remaining_courses: 'Không còn môn nào cần học',
  root_lb_equals_ub: 'Chạm cận dưới',
  global_lb_equals_ub: 'Chạm cận dưới',
  global_lb_proved_optimal: 'Chạm cận dưới',
  exact_bnb_optimal: 'Đã duyệt hết',
  exact_bnb_proved_ub_optimal: 'Đã duyệt hết',
  exact_simultaneous_electives_optimal: 'Đã duyệt hết cả môn tự chọn',
  time_limit_reached: 'Hết thời gian tính, đây là lộ trình tốt nhất tìm được',
  time_limit_or_combo_budget_reached: 'Hết thời gian tính, đây là lộ trình tốt nhất tìm được',
  time_limit_no_incumbent: 'Hết thời gian mà chưa tìm được lộ trình',
  time_limit_or_combo_budget_no_incumbent: 'Hết thời gian mà chưa tìm được lộ trình',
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
  onScheduleComputed,
  onLoadPlan,
  onPlansChanged,
  onOpenAuth,
}: PlannerTabProps) {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [planTitle, setPlanTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const courseMap = new Map((curriculum?.courses ?? []).map((c) => [c.code, c]));

  async function handleRun() {
    if (!curriculum) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.schedule(curriculum.id, {
        algorithm: config.algorithm,
        max_courses: config.maxCourses,
        max_credits: config.maxCredits,
        start_term_parity: config.startParity,
        use_parity: config.useParity,
        use_coreqs: config.useCoreqs,
        forced_courses: forcedCourses,
        passed,
        time_limit_s: 5.0,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      onScheduleComputed(res, config);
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
      setNotice('Đã tải xuống tệp PDF lộ trình học tập (UTF-8 Tiếng Việt).');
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
      setNotice(`Đã lưu lộ trình "${title}".`);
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

  const badge = schedule ? STATUS_LABELS[schedule.status] ?? STATUS_LABELS.feasible : null;
  const isPureUnitAlgo =
    config.algorithm === 'unbounded_dp' ||
    config.algorithm === 'hu' ||
    config.algorithm === 'coffman_graham';

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* F3 Constraints Toolbar */}
      <div className="workspace-toolbar text-xs">
        <label className="flex items-center gap-1.5">
          <span className="text-[var(--text-secondary)]">Thuật toán</span>
          <select
            value={config.algorithm}
            onChange={(e) =>
              onConfigChange({ ...config, algorithm: e.target.value as ScheduleAlgorithm })
            }
            className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2 font-medium"
          >
            <option value="branch_and_bound">Branch &amp; Bound (Tối ưu M4)</option>
            <option value="list_heuristic">List Heuristic (Critical Path)</option>
            <option value="unbounded_dp">Unbounded DP (k = ∞, L = ∞)</option>
            <option value="coffman_graham">Coffman–Graham (Tối ưu k = 2)</option>
            <option value="hu">Thuật toán Hu (Rừng In/Out-tree)</option>
          </select>
        </label>

        <label
          className={`flex items-center gap-1.5 ${config.algorithm === 'unbounded_dp' ? 'opacity-45' : ''}`}
          title={config.algorithm === 'unbounded_dp' ? 'Unbounded DP giả định k = ∞' : undefined}
        >
          <span className="text-[var(--text-secondary)]">Max môn (k)</span>
          <input
            type="number"
            min={1}
            max={20}
            disabled={config.algorithm === 'unbounded_dp'}
            value={config.maxCourses}
            onChange={(e) =>
              onConfigChange({ ...config, maxCourses: Math.max(1, Number(e.target.value) || 1) })
            }
            className="w-16 h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2"
          />
        </label>

        <label
          className={`flex items-center gap-1.5 ${isPureUnitAlgo ? 'opacity-45' : ''}`}
          title={isPureUnitAlgo ? 'Thuật toán lý thuyết này chỉ xét ràng buộc tiên quyết + số môn k' : undefined}
        >
          <span className="text-[var(--text-secondary)]">Max TC (L)</span>
          <input
            type="number"
            min={3}
            max={40}
            disabled={isPureUnitAlgo}
            value={config.maxCredits}
            onChange={(e) =>
              onConfigChange({ ...config, maxCredits: Math.max(3, Number(e.target.value) || 3) })
            }
            className="w-16 h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2"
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
            className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2"
          >
            <option value="odd">Kỳ lẻ (HK1)</option>
            <option value="even">Kỳ chẵn (HK2)</option>
          </select>
        </label>

        <label className={`inline-flex items-center gap-1.5 cursor-pointer ${isPureUnitAlgo ? 'opacity-45' : ''}`}>
          <input
            type="checkbox"
            disabled={isPureUnitAlgo}
            checked={config.useParity}
            onChange={(e) => onConfigChange({ ...config, useParity: e.target.checked })}
            className="accent-[var(--accent)]"
          />
          <span>Chẵn/lẻ</span>
        </label>

        <label className={`inline-flex items-center gap-1.5 cursor-pointer ${isPureUnitAlgo ? 'opacity-45' : ''}`}>
          <input
            type="checkbox"
            disabled={isPureUnitAlgo}
            checked={config.useCoreqs}
            onChange={(e) => onConfigChange({ ...config, useCoreqs: e.target.checked })}
            className="accent-[var(--accent)]"
          />
          <span>Song hành (Q)</span>
        </label>

        <div className="toolbar-end">
          <button type="button" disabled={loading || !curriculum || hasCycle} onClick={() => void handleRun()} className="run-button">
            <Play size={14} />
            <span>{loading ? 'Đang tối ưu...' : 'Tối ưu lộ trình'}</span>
          </button>
          <button
            type="button"
            disabled={exporting || !schedule || schedule.semesters.length === 0}
            onClick={() => void handleExportPdf()}
            className="viz-tool h-8"
          >
            <FileDown size={14} />
            <span>{exporting ? 'Đang xuất...' : 'Xuất PDF'}</span>
          </button>
        </div>
      </div>

      {/* Forced electives from F4 */}
      {forcedCourses.length > 0 && (
        <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)]/60 flex items-center gap-2 flex-wrap text-xs">
          <span className="font-semibold text-[var(--accent)]">Môn bắt buộc đưa từ Gợi ý nghề nghiệp (F4):</span>
          {forcedCourses.map((code) => (
            <span
              key={code}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--accent)]/40 bg-[var(--bg-panel)] font-mono"
            >
              {code}
              <button type="button" onClick={() => onRemoveForced(code)} aria-label={`Bỏ ${code}`}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [&>*]:shrink-0">
        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-400">
            {notice}
          </div>
        )}

        {stale && (
          <div role="status" className="notice-amber rounded-xl px-4 py-3 text-xs flex items-center gap-3">
            <span className="flex-1">Bảng điểm hoặc ràng buộc đã thay đổi. Lộ trình dưới đây là bản cũ.</span>
            <button type="button" disabled={loading} onClick={() => void handleRun()} className="notice-action h-7 px-3 rounded-md font-semibold">Xếp lại</button>
          </div>
        )}
        {schedule?.warning && (
          <div className="notice-amber rounded-xl px-4 py-3 text-xs">{schedule.warning}</div>
        )}
        {schedule ? (
          <>
            {/* M4 Optimization Metadata & N1 Official Comparison */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="panel p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)] mb-1">Trạng thái nghiệm (M4)</div>
                <div className="flex items-center gap-2">
                  {badge && (
                    <span className={`px-2 py-0.5 rounded-md border text-xs font-semibold ${badge.cls}`}>
                      {badge.text}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-1.5">
                  {reasonText(schedule.stop_reason)} · {schedule.runtime_ms.toFixed(1)} ms
                </div>
              </div>

              <div className="panel p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)] mb-1 flex items-center gap-1">
                  <Gauge size={12} /> Cận dưới / Cận trên / Gap
                </div>
                <div className="text-lg font-bold font-mono">
                  LB {schedule.lb || '—'} · UB {schedule.ub ?? '—'}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Gap: {schedule.gap != null ? `${(schedule.gap * 100).toFixed(1)}%` : '—'} · Nút B&amp;B:{' '}
                  {schedule.nodes_explored}
                </div>
              </div>

              <div className="panel p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)] mb-1">
                  So sánh kế hoạch chuẩn (N1)
                </div>
                <div className="text-lg font-bold text-[var(--accent)]">
                  {schedule.total_semesters} kỳ{' '}
                  {schedule.official_comparison.official_semesters != null && (
                    <span className="text-xs font-normal text-[var(--text-secondary)]">
                      / Chuẩn {schedule.official_comparison.official_semesters} kỳ
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Tổng xếp lịch: {schedule.official_comparison.total_scheduled_credits} TC
                  {schedule.official_comparison.saved_semesters != null &&
                    schedule.official_comparison.saved_semesters > 0 && (
                      <span className="text-emerald-400 font-medium">
                        {' '}
                        (Rút ngắn {schedule.official_comparison.saved_semesters} kỳ)
                      </span>
                    )}
                </div>
              </div>

              <div className="panel p-3.5 flex flex-col justify-between gap-2">
                <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
                  <Save size={12} /> Lưu lộ trình cá nhân (F6)
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    placeholder="Tên lộ trình..."
                    className="flex-1 min-w-0 h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2 text-xs"
                  />
                  <button
                    type="button"
                    disabled={saving || schedule.semesters.length === 0}
                    onClick={() => void handleSavePlan()}
                    className="viz-tool h-8"
                  >
                    {user ? 'Lưu' : 'Đăng nhập'}
                  </button>
                </div>
              </div>
            </div>

            {schedule.semesters.length === 0 && schedule.status !== 'optimal' ? (
              <div className="panel p-6 text-center text-sm text-red-400">
                <strong>Không tìm thấy lộ trình thỏa mãn ràng buộc:</strong> {reasonText(schedule.stop_reason)}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {schedule.semesters.map((sem, idx) => {
                  const termNum = idx + 1;
                  const termParity =
                    termNum % 2 === 1
                      ? scheduledStartParity
                      : scheduledStartParity === 'odd'
                        ? 'even'
                        : 'odd';
                  const termCredits = schedule.official_comparison.per_term_credits[idx] ?? 0;
                  return (
                    <div key={termNum} className="panel flex flex-col">
                      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/70 flex items-center justify-between">
                        <div className="font-semibold text-xs flex items-center gap-2">
                          <span>Học kỳ {termNum}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[var(--text-secondary)]">
                            {termParity === 'odd' ? 'Kỳ lẻ' : 'Kỳ chẵn'}
                          </span>
                        </div>
                        <span className="text-xs font-mono font-semibold text-[var(--accent)]">
                          {termCredits} TC · {sem.length} môn
                        </span>
                      </div>
                      <div className="p-2.5 flex flex-col gap-1.5 flex-1">
                        {sem.length === 0 ? (
                          <div className="text-xs italic text-[var(--text-secondary)] py-3 text-center">
                            Kỳ trống (chờ mở lớp đúng kỳ chẵn/lẻ)
                          </div>
                        ) : (
                          sem.map((code) => {
                            const c = courseMap.get(code);
                            return (
                              <div
                                key={code}
                                className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono font-semibold text-[11px]">{code}</span>
                                  <div className="flex items-center gap-1">
                                    {c?.elective_group && (
                                      <span className="text-[10px] px-1.5 rounded bg-[var(--accent)]/15 text-[var(--accent)]">
                                        {c.elective_group}
                                      </span>
                                    )}
                                    <span className="text-[11px] text-[var(--text-secondary)]">
                                      {c?.credits ?? 0} TC
                                    </span>
                                  </div>
                                </div>
                                <div className="text-[11px] text-[var(--text-secondary)] truncate">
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
          </>
        ) : (
          <div className="panel empty-workspace">
            <div className="empty-icon">
              <CalendarClock size={30} />
            </div>
            <h3>Tối ưu hóa lộ trình học tập (F3)</h3>
            <p>
              Thiết lập giới hạn môn (k), tín chỉ (L), kỳ chẵn/lẻ và môn song hành rồi bấm{' '}
              <b>Tối ưu lộ trình</b> để chạy Branch &amp; Bound hoặc Heuristic.
            </p>
            {hasCycle && <p className="text-red-400">CTĐT đang có chu trình tiên quyết nên chưa xếp được lịch. Hãy sửa tệp ở thẻ CTĐT &amp; Hasse.</p>}
            <button type="button" disabled={loading || !curriculum || hasCycle} onClick={() => void handleRun()} className="run-button">
              <Play size={14} /> {loading ? 'Đang tối ưu...' : 'Chạy tối ưu ngay'}
            </button>
          </div>
        )}

        {/* Saved personal plans list (F6) */}
        {user && savedPlans.length > 0 && (
          <div className="panel p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold mb-2">
              <BookmarkCheck size={14} className="text-emerald-400" />
              <span>Lộ trình đã lưu của {user.username} ({savedPlans.length})</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {savedPlans.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{p.title}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {p.custom_name || p.curriculum_id} · {p.semesters.length} kỳ · {p.passed_courses.length} môn đã học
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadPlan(p)}
                      className="viz-tool text-[11px] px-2 py-1"
                      title="Khôi phục bảng điểm và lộ trình này"
                    >
                      Tải lại
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePlan(p.id)}
                      className="icon-button text-red-400"
                      title="Xóa lộ trình"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
