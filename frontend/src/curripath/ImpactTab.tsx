import { useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Note, Toggle } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CourseItem,
  type CurriculumDetail,
  type FailureRiskRankingResponse,
  type ImpactAlgorithm,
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

function hasSchedule(impact: ImpactResponse) {
  return ['optimal', 'feasible'].includes(impact.new_schedule.status);
}

function RiskRanking({
  ranking,
  algorithm,
  courseMap,
  onOpen,
  disabled,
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
  const approximate =
    algorithm === 'list_heuristic' ||
    ranking.items.some(({ impact }) => impact.new_schedule.status === 'feasible');

  return (
    <section aria-labelledby="ranking-title">
      <h2 id="ranking-title" role="status" className="headline num">
        {ranking.delayed_courses > 0
          ? `${ranking.delayed_courses}/${ranking.total_courses} môn gây trễ, nhiều nhất ${ranking.max_delay} kỳ`
          : unknown > 0
            ? 'Chưa tìm thấy môn nào gây trễ'
            : 'Không môn nào gây trễ tốt nghiệp'}
      </h2>
      <p className="muted prose mt-1 mb-3">
        {approximate && 'Kết quả ước tính. '}
        {unknown > 0 && `Chưa xếp lại được ${unknown} môn. `}
        Bấm vào một dòng để xem lộ trình mới. Số môn bị dời không tính môn học lại và môn thay thế.
      </p>
      <div className="overflow-x-auto">
        <table className="table num" aria-label="Bảng xếp hạng môn găng">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Mã</th>
              <th scope="col" className="max-md:hidden">Tên học phần</th>
              <th scope="col">Kỳ học</th>
              <th scope="col">Độ trễ</th>
              <th scope="col">Môn bị dời</th>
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
                  className="cursor-pointer hover:bg-[var(--brand-tint)] focus-within:bg-[var(--brand-tint)]"
                >
                  <td className="muted">{idx + 1}</td>
                  <td>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Xem mô phỏng trượt ${item.code}`}
                      className="code"
                    >
                      {item.code}
                    </button>
                  </td>
                  <td className="max-md:hidden">{courseMap.get(item.code)?.name}</td>
                  <td>HK {item.earliest_term}</td>
                  <td className="font-semibold">
                    {!valid ? (
                      'Chưa rõ'
                    ) : delay > 0 ? (
                      <span className="text-[var(--red)]">+{delay} kỳ</span>
                    ) : (
                      `${delay} kỳ`
                    )}
                  </td>
                  <td>{valid ? item.shifted_count : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ranking.items.length > 10 && (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)} className="btn btn-small mt-3">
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

  const replanned = !!impact && hasSchedule(impact);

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
            <button key={code} type="button" disabled={busy} onClick={() => toggleFailed(code)} className="chip" aria-label={`Bỏ chọn ${code}`}>
              <span className="code text-[var(--red)]">{code}</span>
              <X size={13} />
            </button>
          ))}
        </div>
        <div className="sentence ml-auto">
          <Toggle
            pressed={allowSwap}
            disabled={busy}
            onToggle={() => {
              clearResults();
              setAllowSwap(!allowSwap);
            }}
            title="Nếu trượt môn tự chọn, cho phép thay bằng môn khác cùng nhóm"
          >
            Cho đổi môn tự chọn
          </Toggle>
          <select
            value={algo}
            disabled={busy}
            onChange={(e) => {
              clearResults();
              setAlgo(e.target.value as ImpactAlgorithm);
            }}
            className="field w-56"
            aria-label="Thuật toán xếp lại"
          >
            <option value="branch_and_bound">Ngắn nhất, Branch &amp; Bound</option>
            <option value="list_heuristic">Nhanh, theo đường găng</option>
          </select>
          <button
            type="button"
            disabled={busy || stale}
            onClick={() => void handleRankAll()}
            className="btn"
            title="Mô phỏng trượt lần lượt từng môn trong lộ trình gốc"
          >
            {rankingLoading ? 'Đang quét…' : 'Quét toàn bộ môn găng (F5)'}
          </button>
          <button
            type="button"
            disabled={busy || (failed.length === 0 && !impact)}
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
            disabled={busy || failed.length === 0}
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

        {ranking && !stale && (
          <RiskRanking
            ranking={ranking}
            algorithm={algo}
            courseMap={courseMap}
            onOpen={openRankedImpact}
            disabled={busy}
          />
        )}

        {impact && !replanned && (
          <div ref={detailsRef} tabIndex={-1}>
            <Note kind="error">
              {impact.warning ?? 'Không thể xếp lại lộ trình với ràng buộc hiện tại.'} Hãy thử tăng số môn hoặc số tín
              chỉ tối đa ở thẻ Lập lộ trình.
            </Note>
          </div>
        )}

        {impact && replanned && (
          <section
            ref={detailsRef}
            tabIndex={-1}
            className={`flex flex-col gap-4 ${ranking && !stale ? 'section' : ''}`}
            aria-label={`Mô phỏng trượt ${impact.failed_courses.join(', ')}`}
          >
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

        <section className={impact || ranking ? 'section' : ''} aria-labelledby="baseline-title">
          <h2 id="baseline-title" className={impact || ranking ? 'title mb-2' : 'headline mb-3'}>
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
            onPick={busy ? undefined : toggleFailed}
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
