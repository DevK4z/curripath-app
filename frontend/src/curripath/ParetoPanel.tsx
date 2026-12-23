import { useState } from 'react';
import { Note } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ParetoPoint,
  type ParetoResponse,
  type ScheduleResponse,
} from './client';
import { formatDecimal } from './formatters';
import type { PlannerConfig } from './PlannerTab';
import { scheduleKey } from './workspaceStorage';

interface ParetoPanelProps {
  curriculum: CurriculumDetail;
  passed: string[];
  forcedCourses: string[];
  config: PlannerConfig;
  /** Lộ trình đang hiện, null khi nó không còn khớp với ràng buộc. */
  applied: ScheduleResponse | null;
  commitConfig: () => PlannerConfig;
  onApply: (schedule: ScheduleResponse, configUsed: PlannerConfig) => void;
}

const describe = (p: ParetoPoint) =>
  `${p.schedule.total_semesters} kỳ, độ lệch chuẩn ${formatDecimal(p.std_dev)} tín chỉ`;

export function ParetoPanel({
  curriculum,
  passed,
  forcedCourses,
  config,
  applied,
  commitConfig,
  onApply,
}: ParetoPanelProps) {
  const [result, setResult] = useState<{ key: string; config: PlannerConfig; data: ParetoResponse } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kết quả chỉ được hiện khi còn đúng với CTĐT, bảng điểm và ràng buộc đang chọn.
  const keyFor = (used: PlannerConfig) =>
    [curriculum.id, curriculum.csv_content ?? '', scheduleKey(used, passed, forcedCourses)].join('|');
  const current = result?.key === keyFor(config) ? result : null;
  const points = current?.data.points ?? [];
  const appliedTerms = applied && JSON.stringify(applied.semesters);
  const isApplied = (p: ParetoPoint) => JSON.stringify(p.schedule.semesters) === appliedTerms;

  async function run() {
    const used = commitConfig();
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.pareto(curriculum.id, {
        max_courses: used.maxCourses,
        max_credits: used.maxCredits,
        start_term_parity: used.startParity,
        use_parity: used.useParity,
        use_coreqs: used.useCoreqs,
        forced_courses: forcedCourses,
        passed,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      setResult({ key: keyFor(used), config: used, data });
    } catch (err) {
      setResult(null);
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  const apply = (p: ParetoPoint) => current && onApply(p.schedule, current.config);

  return (
    <section className="section flex flex-col gap-4" aria-labelledby="pareto-title">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="prose">
          <h2 id="pareto-title" className="title">Học lâu hơn để nhẹ hơn? (biên Pareto)</h2>
          <p className="muted">
            So lộ trình ngắn nhất với các lộ trình dài hơn một hoặc hai kỳ nhưng chia tín chỉ đều hơn. Bấm vào một điểm
            trên biên để dùng lộ trình đó.
          </p>
        </div>
        <button type="button" disabled={loading} onClick={() => void run()} className="btn">
          {loading ? 'Đang tính…' : 'Tính biên Pareto'}
        </button>
      </div>

      {error && <Note kind="error">{error}</Note>}
      {current && points.length === 0 && <p role="status">Không có lộ trình nào thỏa các ràng buộc đang chọn.</p>}
      {points.length > 0 && (
        <div className="grid gap-x-10 gap-y-6 xl:grid-cols-2 items-start">
          <ParetoChart points={points} isApplied={isApplied} onApply={apply} />
          <div className="min-w-0 flex flex-col gap-3">
            <div className="overflow-x-auto">
              <table className="table num">
                <thead>
                  <tr>
                    <th scope="col">Số kỳ</th>
                    <th scope="col">Độ lệch chuẩn</th>
                    <th scope="col">Nặng nhất trừ nhẹ nhất</th>
                    <th scope="col">Đánh giá</th>
                    <th scope="col"><span className="sr-only">Thao tác</span></th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={JSON.stringify(p.schedule.semesters)}>
                      <td className="font-semibold whitespace-nowrap">{p.schedule.total_semesters} kỳ</td>
                      <td className="whitespace-nowrap">{formatDecimal(p.std_dev)} TC</td>
                      <td className="whitespace-nowrap">{p.credit_range} TC</td>
                      <td>
                        {p.on_front ? 'Trên biên' : 'Bị trội'}
                        {p.schedule.algorithm !== 'pareto_balance' && ', chưa cân bằng'}
                        {p.balance_proven && ', đều nhất có thể'}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {isApplied(p) ? (
                          <b>Đang dùng</b>
                        ) : (
                          p.on_front && (
                            <button
                              type="button"
                              onClick={() => apply(p)}
                              aria-label={`Áp dụng lộ trình ${describe(p)}`}
                              className="btn btn-small"
                            >
                              Áp dụng
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted prose">
              Mọi điểm dùng cùng một tập môn, là tập môn của lộ trình ngắn nhất. “Đều nhất có thể” nghĩa là độ lệch đã
              chạm cận dưới; các điểm còn lại là kết quả tốt nhất mà tìm kiếm cục bộ tìm được.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

const W = 640;
const H = 260;
const LEFT = 52;
const RIGHT = 120;
const TOP = 22;
const BOTTOM = 52;

/** Bước chia trục tung: 1, 2 hoặc 5 nhân lũy thừa của 10, cho khoảng bốn vạch. */
function tickStep(max: number): number {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5].find((m) => m * power >= raw) ?? 10) * power;
}

interface ParetoChartProps {
  points: ParetoPoint[];
  isApplied: (p: ParetoPoint) => boolean;
  onApply: (p: ParetoPoint) => void;
}

function ParetoChart({ points, isApplied, onApply }: ParetoChartProps) {
  const [active, setActive] = useState<ParetoPoint | null>(null);
  const terms = [...new Set(points.map((p) => p.schedule.total_semesters))].sort((a, b) => a - b);
  const [first, last] = [terms[0], terms[terms.length - 1]];
  const step = tickStep(Math.max(1, ...points.map((p) => p.std_dev)));
  const ticks = Array.from(
    { length: Math.ceil(Math.max(1, ...points.map((p) => p.std_dev)) / step - 1e-9) + 1 },
    (_, i) => i * step,
  );
  const top = ticks[ticks.length - 1];
  const x = (semesters: number) =>
    first === last ? (LEFT + W - RIGHT) / 2 : LEFT + 24 + ((semesters - first) / (last - first)) * (W - RIGHT - LEFT - 24);
  const y = (std: number) => H - BOTTOM - (std / top) * (H - BOTTOM - TOP);
  const at = (p: ParetoPoint) => ({ cx: x(p.schedule.total_semesters), cy: y(p.std_dev) });

  const front = points.filter((p) => p.on_front);
  const line = front
    .map((p, i) => (i === 0 ? `M${at(p).cx},${at(p).cy}` : `H${at(p).cx}V${at(p).cy}`))
    .join('');

  return (
    <figure className="min-w-0 flex flex-col gap-1.5">
      <div className="overflow-x-auto">
        <div className="relative min-w-[480px] max-w-[760px]">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="group" aria-label="Biểu đồ biên Pareto">
            {ticks.map((t) => (
              <g key={t} aria-hidden="true">
                <line x1={LEFT} x2={W - RIGHT + 16} y1={y(t)} y2={y(t)} stroke="var(--rule)" />
                <text x={LEFT - 8} y={y(t) + 4} textAnchor="end" fontSize="12.5" fill="var(--ink-2)">
                  {formatDecimal(t, step < 1 ? 1 : 0)}
                </text>
              </g>
            ))}
            {Array.from({ length: last - first + 1 }, (_, i) => first + i).map((n) => (
              <text key={n} x={x(n)} y={H - BOTTOM + 25} textAnchor="middle" fontSize="12.5" fill="var(--ink-2)" aria-hidden="true">
                {n} kỳ
              </text>
            ))}
            <text x={LEFT - 40} y={11} fontSize="12.5" fill="var(--ink-2)" aria-hidden="true">
              Độ lệch chuẩn (tín chỉ)
            </text>
            <text x={(LEFT + W - RIGHT) / 2} y={H - 6} textAnchor="middle" fontSize="12.5" fill="var(--ink-2)" aria-hidden="true">
              Số học kỳ
            </text>
            <path d={line} fill="none" stroke="var(--post)" strokeWidth="2" aria-hidden="true" />

            {points
              .filter((p) => !p.on_front)
              .map((p) => (
                <g
                  key={JSON.stringify(p.schedule.semesters)}
                  role="img"
                  tabIndex={0}
                  aria-label={`Bị trội: ${describe(p)}`}
                  onMouseEnter={() => setActive(p)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(p)}
                  onBlur={() => setActive(null)}
                  className="outline-none"
                >
                  <circle {...at(p)} r="14" fill="transparent" />
                  <circle {...at(p)} r="5" fill="var(--paper)" stroke="var(--ink-2)" strokeWidth="2" />
                </g>
              ))}
            {front.map((p) => {
              const { cx, cy } = at(p);
              return (
                <g
                  key={JSON.stringify(p.schedule.semesters)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Chọn lộ trình ${describe(p)}`}
                  aria-pressed={isApplied(p)}
                  onClick={() => onApply(p)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onApply(p);
                    }
                  }}
                  onMouseEnter={() => setActive(p)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(p)}
                  onBlur={() => setActive(null)}
                  className="cursor-pointer outline-none"
                >
                  <rect x={cx - 16} y={cy - 22} width="116" height="38" fill="transparent" />
                  {(isApplied(p) || active === p) && (
                    <circle cx={cx} cy={cy} r="11" fill="none" stroke="var(--post)" strokeWidth="2" />
                  )}
                  <circle cx={cx} cy={cy} r="7" fill="var(--post)" stroke="var(--paper)" strokeWidth="2" />
                  <text x={cx + 14} y={cy - 8} fontSize="13" fontWeight="600" fill="var(--ink)">
                    {p.schedule.total_semesters} kỳ, lệch {formatDecimal(p.std_dev)}
                  </text>
                </g>
              );
            })}
          </svg>
          {active && (
            <div
              role="tooltip"
              className="tooltip num -translate-x-1/2"
              style={{
                left: `${(at(active).cx / W) * 100}%`,
                top: `calc(${(at(active).cy / H) * 100}% + 16px)`,
              }}
            >
              <b>{describe(active)}</b>
              <br />
              Tín chỉ từng kỳ: {active.term_credits.join(', ')}
            </div>
          )}
        </div>
      </div>
      <figcaption className="legend">
        <span><i className="w-3 h-3 rounded-full bg-[var(--post)]" /> Trên biên, chọn được</span>
        <span><i className="w-3 h-3 rounded-full border-2 border-[var(--ink-2)]" /> Bị trội</span>
      </figcaption>
    </figure>
  );
}
