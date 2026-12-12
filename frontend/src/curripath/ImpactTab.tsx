import { useState } from 'react';
import { AlertTriangle, Play, RefreshCw } from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ImpactResponse,
  type ScheduleResponse,
} from './client';
import type { PlannerConfig } from './PlannerTab';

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

  const courseMap = new Map((curriculum?.courses ?? []).map((c) => [c.code, c]));

  function toggleFailed(code: string) {
    setImpact(null);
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

  // Máy chủ trả 0 kỳ khi không xếp lại được; đừng hiện thành "không trễ".
  const replanned = !!impact && ['optimal', 'feasible'].includes(impact.new_schedule.status);

  if (!baseline || baseline.semesters.length === 0) {
    return (
      <div className="flex-1 p-4 flex">
        <div className="panel empty-workspace w-full">
          <div className="empty-icon">
            <AlertTriangle size={30} />
          </div>
          <h3>Chưa có lộ trình gốc để phân tích (F5)</h3>
          <p>
            Vui lòng chạy tối ưu lộ trình ở tab <b>Lập lộ trình</b> trước, sau đó quay lại đây để mô
            phỏng tác động khi trượt một hoặc nhiều học phần.
          </p>
          <button type="button" onClick={onGoToPlanner} className="run-button">
            Mở tab Lập lộ trình
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="workspace-toolbar text-xs">
        <span className="font-semibold flex items-center gap-1.5">
          <AlertTriangle size={14} className="text-amber-400" />
          Mô phỏng trượt môn sau thi (F5)
        </span>
        <span className="text-[var(--text-secondary)]">
          Đã chọn trượt: <b>{failed.length > 0 ? failed.join(', ') : 'Chưa chọn'}</b>
        </span>

        <label className="inline-flex items-center gap-1.5 cursor-pointer ml-2">
          <input
            type="checkbox"
            checked={allowSwap}
            onChange={(e) => setAllowSwap(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          <span>Cho phép đổi môn tự chọn thay thế</span>
        </label>

        <select
          value={algo}
          onChange={(e) => setAlgo(e.target.value as 'branch_and_bound' | 'list_heuristic')}
          className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2"
        >
          <option value="branch_and_bound">Exact Branch &amp; Bound</option>
          <option value="list_heuristic">List Heuristic (Nhanh)</option>
        </select>

        <div className="toolbar-end">
          <button type="button" onClick={() => { setFailed([]); setImpact(null); }} className="viz-tool h-8">
            <RefreshCw size={13} /> Chọn lại
          </button>
          <button
            type="button"
            disabled={loading || failed.length === 0}
            onClick={() => void handleAnalyze()}
            className="run-button"
          >
            <Play size={14} />
            <span>{loading ? 'Đang phân tích...' : 'Phân tích tác động'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [&>*]:shrink-0">
        {stale && (
          <div role="status" className="notice-amber rounded-xl px-4 py-3 text-xs flex items-center gap-3">
            <span className="flex-1">Bảng điểm hoặc ràng buộc đã thay đổi sau khi xếp lộ trình gốc.</span>
            <button type="button" onClick={onGoToPlanner} className="notice-action h-7 px-3 rounded-md font-semibold">Xếp lại</button>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {error}
          </div>
        )}

        {/* Course selector from baseline semesters */}
        <div className="panel p-3.5">
          <div className="text-xs font-semibold mb-2">
            1. Bấm chọn môn học giả lập trượt từ lộ trình gốc ({baseline.total_semesters} kỳ):
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            {baseline.semesters.map((sem, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-2"
              >
                <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-1.5">
                  Học kỳ {idx + 1}
                </div>
                <div className="flex flex-wrap gap-1">
                  {sem.map((code) => {
                    const isFailed = failed.includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => toggleFailed(code)}
                        title={courseMap.get(code)?.name ?? code}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                          isFailed
                            ? 'bg-red-500 text-white border-red-500 font-bold'
                            : 'bg-[var(--bg-panel)] border-[var(--border)] hover:border-red-400'
                        }`}
                      >
                        {code}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {impact && !replanned && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {impact.warning ?? 'Không thể xếp lại lộ trình với ràng buộc hiện tại.'} Thử tăng số môn hoặc số tín chỉ tối đa ở thẻ Lập lộ trình.
          </div>
        )}

        {impact && replanned && (
          <>
            {/* KPI Result Strip */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="panel p-4">
                <div className="text-xs text-[var(--text-secondary)]">Độ trễ tốt nghiệp</div>
                <div
                  className={`text-2xl font-bold mt-1 ${
                    impact.delay_semesters > 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {impact.delay_semesters > 0
                    ? `+${impact.delay_semesters} học kỳ`
                    : impact.delay_semesters === 0
                      ? 'Không trễ (0 kỳ)'
                      : `${impact.delay_semesters} kỳ`}
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-1">
                  Lộ trình gốc {impact.baseline_semesters} kỳ → Mới {impact.new_semesters} kỳ
                </div>
              </div>

              <div className="panel p-4">
                <div className="text-xs text-[var(--text-secondary)]">Kỳ cố định sau thi</div>
                <div className="text-2xl font-bold mt-1">HK 1 – HK {impact.fail_term}</div>
                <div className="text-xs text-[var(--text-secondary)] mt-1">
                  Các môn đã qua ở HK ≤ {impact.fail_term} giữ nguyên, chỉ xếp lại từ HK{' '}
                  {impact.fail_term + 1}.
                </div>
              </div>

              <div className="panel p-4">
                <div className="text-xs text-[var(--text-secondary)]">Học phần bị dời lịch</div>
                <div className="text-2xl font-bold mt-1 text-amber-400">
                  {impact.affected_courses.length} môn
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-1">
                  Trượt: {impact.failed_courses.join(', ')}
                </div>
              </div>
            </div>

            {impact.warning && (
              <div className="notice-amber rounded-xl px-4 py-3 text-xs">{impact.warning}</div>
            )}

            {/* Affected courses table */}
            {impact.affected_courses.length > 0 && (
              <div className="panel overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)] text-xs font-semibold">
                  Danh sách học phần bị ảnh hưởng dây chuyền
                </div>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                      <th className="p-2.5">Mã HP</th>
                      <th className="p-2.5">Tên học phần</th>
                      <th className="p-2.5">Kỳ gốc</th>
                      <th className="p-2.5">Kỳ mới</th>
                      <th className="p-2.5">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {impact.affected_courses.map((item) => {
                      const delta = item.old_term > 0 ? item.new_term - item.old_term : 0;
                      return (
                        <tr key={item.code} className="border-b border-[var(--border)]/60">
                          <td className="p-2.5 font-mono font-semibold">{item.code}</td>
                          <td className="p-2.5">{courseMap.get(item.code)?.name ?? item.code}</td>
                          <td className="p-2.5">
                            {item.old_term > 0 ? `HK ${item.old_term}` : 'Môn thay thế'}
                          </td>
                          <td className="p-2.5 font-semibold text-[var(--accent)]">
                            HK {item.new_term}
                          </td>
                          <td
                            className={`p-2.5 font-mono font-semibold ${
                              delta > 0 ? 'text-red-400' : 'text-emerald-400'
                            }`}
                          >
                            {item.old_term === 0 ? 'Mới' : delta > 0 ? `+${delta} kỳ` : `${delta} kỳ`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="panel p-3.5">
              <div className="flex items-center gap-2 mb-2 text-xs font-semibold">
                <span className="flex-1">Lộ trình mới sau khi trượt ({impact.new_semesters} kỳ)</span>
                <button type="button" onClick={() => onUseSchedule(impact.new_schedule)} className="viz-tool h-8">
                  Dùng lộ trình này
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                {impact.new_schedule.semesters.map((sem, idx) => (
                  <div key={idx} className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-2">
                    <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-1.5">
                      Học kỳ {idx + 1} · {impact.new_schedule.official_comparison.per_term_credits[idx] ?? 0} TC
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {sem.map((code) => (
                        <span
                          key={code}
                          title={courseMap.get(code)?.name ?? code}
                          className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                            impact.affected_courses.some((a) => a.code === code)
                              ? 'border-amber-500/60 bg-amber-500/10 font-semibold'
                              : 'border-[var(--border)] bg-[var(--bg-panel)]'
                          }`}
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
