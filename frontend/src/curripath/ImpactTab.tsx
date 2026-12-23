import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Note, Toggle } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ImpactResponse,
  type ScheduleResponse,
} from './client';
import type { PlannerConfig } from './PlannerTab';
import { SemesterBoard, TraceLegend } from './SemesterBoard';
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

  const replanned = !!impact && ['optimal', 'feasible'].includes(impact.new_schedule.status);

  if (!baseline || baseline.semesters.length === 0) {
    return (
      <div className="page">
        <h2 className="headline">Chưa có lộ trình gốc để mô phỏng</h2>
        <p className="muted prose mt-1 mb-4">
          Xếp lộ trình trước, rồi quay lại đây chọn môn bị trượt để xem những môn nào phải dời và tốt nghiệp trễ mấy kỳ.
        </p>
        <button type="button" onClick={onGoToPlanner} className="btn btn-main">Mở Lập lộ trình</button>
      </div>
    );
  }

  const delay = impact?.delay_semesters ?? 0;

  return (
    <>
      <div className="toolbar">
        <p className="title">
          {failed.length > 0 ? `Nếu trượt ${failed.length} môn` : 'Bấm vào những môn bị trượt'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {failed.map((code) => (
            <button key={code} type="button" onClick={() => toggleFailed(code)} className="chip" aria-label={`Bỏ chọn ${code}`}>
              <span className="code text-[var(--red)]">{code}</span>
              <X size={13} />
            </button>
          ))}
        </div>
        <div className="sentence ml-auto">
          <Toggle
            pressed={allowSwap}
            onToggle={() => setAllowSwap((v) => !v)}
            title="Nếu trượt môn tự chọn, cho phép thay bằng môn khác cùng nhóm"
          >
            Cho đổi môn tự chọn
          </Toggle>
          <select
            value={algo}
            onChange={(e) => setAlgo(e.target.value as 'branch_and_bound' | 'list_heuristic')}
            className="field w-56"
            aria-label="Thuật toán xếp lại"
          >
            <option value="branch_and_bound">Ngắn nhất, Branch &amp; Bound</option>
            <option value="list_heuristic">Nhanh, theo đường găng</option>
          </select>
          <button
            type="button"
            disabled={failed.length === 0 && !impact}
            onClick={() => {
              setFailed([]);
              setImpact(null);
              setError(null);
            }}
            className="btn"
          >
            Chọn lại
          </button>
          <button
            type="button"
            disabled={loading || failed.length === 0}
            onClick={() => void handleAnalyze()}
            className="btn btn-main"
          >
            {loading ? 'Đang tính…' : 'Phân tích tác động'}
          </button>
        </div>
      </div>

      <div className="page">
        {stale && (
          <Note
            kind="warn"
            action={
              <button type="button" onClick={onGoToPlanner} className="btn btn-small">Về Lập lộ trình</button>
            }
          >
            Bảng điểm hoặc ràng buộc đã thay đổi sau khi xếp lộ trình gốc.
          </Note>
        )}
        {error && <Note kind="error" onClose={() => setError(null)} closeLabel="Đóng lỗi">{error}</Note>}

        {impact && !replanned && (
          <Note kind="error">
            {impact.warning ?? 'Không thể xếp lại lộ trình với ràng buộc hiện tại.'} Hãy thử tăng số môn hoặc số tín chỉ
            tối đa ở thẻ Lập lộ trình.
          </Note>
        )}

        {impact && replanned && (
          <section className="flex flex-col gap-4" aria-label="Kết quả phân tích">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
              <div>
                <h2 className="headline">
                  {delay > 0 ? (
                    <>Tốt nghiệp trễ <span className="text-[var(--red)]">+{delay} học kỳ</span></>
                  ) : delay === 0 ? (
                    'Không trễ kỳ nào'
                  ) : (
                    `Sớm hơn ${-delay} kỳ`
                  )}
                </h2>
                <p className="mt-1 num">
                  {impact.new_semesters === impact.baseline_semesters
                    ? `Lộ trình vẫn ${impact.new_semesters} kỳ`
                    : `Lộ trình từ ${impact.baseline_semesters} kỳ thành ${impact.new_semesters} kỳ`}
                  , {impact.affected_courses.length} môn phải dời hoặc đổi.{' '}
                  {impact.fail_term === 1 ? 'HK 1' : `HK 1 đến HK ${impact.fail_term}`} giữ nguyên, xếp lại từ HK {impact.fail_term + 1}.
                </p>
              </div>
              <button type="button" onClick={() => onUseSchedule(impact.new_schedule)} className="btn btn-main">
                Áp dụng lộ trình này
              </button>
            </div>

            {impact.warning && <Note kind="warn">{impact.warning}</Note>}

            <SemesterBoard
              semesters={impact.new_schedule.semesters}
              courses={courseMap}
              loads={impact.new_schedule.official_comparison.per_term_credits}
              limit={config.maxCredits}
              startParity={config.startParity}
              keptThrough={impact.fail_term}
              mark={(code) => {
                const moved = affectedMap.get(code);
                if (impact.failed_courses.includes(code)) return 'retake';
                return moved && (moved.old_term === 0 ? 'new' : 'moved');
              }}
              tag={(code) => {
                const moved = affectedMap.get(code);
                return moved && (moved.old_term === 0 ? 'thay thế' : `từ HK ${moved.old_term}`);
              }}
            />
            <TraceLegend keys={false}>
              <span><i className="key key-red" /> Học lại</span>
              <span><i className="key key-pre" /> Bị dời</span>
              <span><i className="key key-post" /> Môn thay thế</span>
            </TraceLegend>

            {impact.affected_courses.length > 0 && (
              <details className="small" open={impact.affected_courses.length <= 8}>
                <summary className="title">Danh sách {impact.affected_courses.length} môn bị ảnh hưởng</summary>
                <div className="overflow-x-auto mt-2">
                  <table className="table num min-w-[540px]">
                    <thead>
                      <tr>
                        <th scope="col">Mã</th>
                        <th scope="col">Tên học phần</th>
                        <th scope="col">Lý do</th>
                        <th scope="col">Kỳ cũ</th>
                        <th scope="col">Kỳ mới</th>
                        <th scope="col">Chênh lệch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {impact.affected_courses.map((item) => {
                        const isSub = item.old_term === 0;
                        const delta = isSub ? 0 : item.new_term - item.old_term;
                        return (
                          <tr key={item.code}>
                            <td className="code">{item.code}</td>
                            <td>{courseMap.get(item.code)?.name ?? item.code}</td>
                            <td>
                              {impact.failed_courses.includes(item.code) ? (
                                <span className="text-[var(--red)] font-semibold">Học lại</span>
                              ) : isSub ? (
                                'Thay thế'
                              ) : (
                                'Dời theo'
                              )}
                            </td>
                            <td>{isSub ? '—' : `HK ${item.old_term}`}</td>
                            <td className="font-semibold">HK {item.new_term}</td>
                            <td>{isSub ? '—' : delta > 0 ? `muộn ${delta} kỳ` : `sớm ${-delta} kỳ`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </section>
        )}

        <section className={impact ? 'section' : ''} aria-labelledby="baseline-title">
          <h2 id="baseline-title" className={impact ? 'title mb-2' : 'headline mb-3'}>
            Lộ trình gốc, {baseline.total_semesters} kỳ
          </h2>
          <SemesterBoard
            semesters={baseline.semesters}
            courses={courseMap}
            loads={baseline.official_comparison.per_term_credits}
            limit={config.maxCredits}
            startParity={config.startParity}
            mark={(code) => (failedSet.has(code) ? 'failed' : undefined)}
            tag={(code) => (failedSet.has(code) ? 'trượt' : undefined)}
            onPick={toggleFailed}
          />
          {!impact && (
            <div className="mt-3">
              <TraceLegend><span><i className="key key-red" /> Trượt</span></TraceLegend>
            </div>
          )}
        </section>

        {curriculum && (
          <UncertaintyPanel curriculum={curriculum} baseline={baseline} passed={passed} config={config} />
        )}
      </div>
    </>
  );
}
