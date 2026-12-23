import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Note } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ScheduleResponse,
  type UncertaintyResponse,
} from './client';
import { formatDecimal } from './formatters';
import type { PlannerConfig } from './PlannerTab';

interface UncertaintyPanelProps {
  curriculum: CurriculumDetail;
  baseline: ScheduleResponse;
  passed: string[];
  config: PlannerConfig;
}

const MAX_PERCENT = 95;
const RUN_OPTIONS = [500, 1000, 2000, 5000] as const;
const percent = (p: number) => (p > 0 && p < 0.001 ? '<0,1%' : `${formatDecimal(p * 100, 1)}%`);

function distributionQuantile(distribution: Array<{ semesters: number; probability: number }>, q: number): number {
  let cumulative = 0;
  for (const item of distribution) {
    cumulative += item.probability;
    if (cumulative >= q - 1e-12) return item.semesters;
  }
  return distribution[distribution.length - 1]?.semesters ?? 0;
}

/** Ô nhập giữ nguyên chuỗi đang gõ; chuỗi không hợp lệ trả về null. */
function parsePercent(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() !== '' && value >= 0 && value <= MAX_PERCENT ? value / 100 : null;
}

export function UncertaintyPanel({ curriculum, baseline, passed, config }: UncertaintyPanelProps) {
  const [risks, setRisks] = useState<Array<{ code: string; text: string }>>([]);
  const [otherText, setOtherText] = useState('5');
  const [runs, setRuns] = useState<number>(1000);
  const [seedText, setSeedText] = useState('2026');
  const [result, setResult] = useState<UncertaintyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const names = useMemo(() => new Map(curriculum.courses.map((c) => [c.code, c.name])), [curriculum.courses]);
  const planned = useMemo(() => baseline.semesters.flat(), [baseline.semesters]);
  const available = planned.filter((code) => !risks.some((r) => r.code === code));

  function change(update: () => void) {
    update();
    setResult(null);
    setError(null);
  }

  async function run() {
    const other = parsePercent(otherText);
    const probs = risks.map((r) => [r.code, parsePercent(r.text)] as const);
    if (other === null || probs.some(([, p]) => p === null)) {
      setError(`Xác suất trượt phải là số từ 0 đến ${MAX_PERCENT}%.`);
      return;
    }
    const trimmedSeed = seedText.trim();
    const parsedSeed = Number(trimmedSeed);
    if (trimmedSeed === '' || !Number.isInteger(parsedSeed)) {
      setError('Seed mô phỏng phải là một số nguyên.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setResult(
        await apiClient.uncertainty(curriculum.id, {
          courses: planned,
          fail_probs: Object.fromEntries(probs) as Record<string, number>,
          default_fail_prob: other,
          runs,
          seed: parsedSeed,
          max_courses: config.maxCourses,
          max_credits: config.maxCredits,
          start_term_parity: config.startParity,
          use_parity: config.useParity,
          use_coreqs: config.useCoreqs,
          passed,
          custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
          custom_name: curriculum.name,
          custom_institution: curriculum.institution,
        }),
      );
    } catch (err) {
      setResult(null);
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="section flex flex-col gap-4" aria-labelledby="uncertainty-title">
      <div className="prose">
        <h2 id="uncertainty-title" className="title">Nếu không biết trước sẽ trượt môn nào (MDP, Monte Carlo)</h2>
        <p className="muted">
          Xác suất trượt là giả định do bạn đặt, không phải số liệu thống kê. Môn trượt phải học lại cho đến khi qua, và
          phần còn lại được xếp lại sau mỗi kỳ.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="sentence">
          {risks.map((r) => (
            <span key={r.code} title={names.get(r.code)} className="chip">
              <span className="code">{r.code}</span>
              <input
                type="text"
                inputMode="decimal"
                value={r.text}
                aria-label={`Xác suất trượt ${r.code} (%)`}
                onChange={(e) =>
                  change(() =>
                    setRisks((prev) => prev.map((x) => (x.code === r.code ? { ...x, text: e.target.value } : x))),
                  )
                }
                className="field field-num h-7"
              />
              %
              <button
                type="button"
                aria-label={`Bỏ ${r.code}`}
                onClick={() => change(() => setRisks((prev) => prev.filter((x) => x.code !== r.code)))}
              >
                <X size={14} />
              </button>
            </span>
          ))}
          <select
            value=""
            aria-label="Thêm môn khó"
            onChange={(e) => change(() => setRisks((prev) => [...prev, { code: e.target.value, text: '30' }]))}
            className="field w-40"
          >
            <option value="" disabled>Thêm môn khó…</option>
            {available.map((code) => (
              <option key={code} value={code}>{code} {names.get(code) ?? ''}</option>
            ))}
          </select>
        </div>
        <label className="sentence">
          {risks.length > 0 ? 'Các môn còn lại trượt' : 'Mọi môn trượt'}
          <input
            type="text"
            inputMode="decimal"
            value={otherText}
            onChange={(e) => change(() => setOtherText(e.target.value))}
            className="field field-num"
          />
          %
        </label>
        <label className="sentence">
          Chạy
          <select
            value={runs}
            aria-label="Số kịch bản mô phỏng"
            onChange={(e) => change(() => setRuns(Number(e.target.value)))}
            className="field num"
          >
            {RUN_OPTIONS.map((n) => (
              <option key={n} value={n}>{n.toLocaleString('vi-VN')}</option>
            ))}
          </select>
          kịch bản
        </label>
        <label className="sentence" title="Cùng seed thì cho lại đúng kết quả cũ">
          Seed
          <input
            type="text"
            inputMode="numeric"
            value={seedText}
            aria-label="Seed mô phỏng"
            onChange={(e) => change(() => setSeedText(e.target.value))}
            className="field field-num w-20"
          />
        </label>
        <button type="button" disabled={loading} onClick={() => void run()} className="btn btn-main">
          {loading ? 'Đang mô phỏng…' : 'Chạy mô phỏng'}
        </button>
      </div>

      {error && <Note kind="error">{error}</Note>}
      {result && <UncertaintyResult result={result} />}
    </section>
  );
}

function UncertaintyResult({ result }: { result: UncertaintyResponse }) {
  const planned = result.no_failure_semesters;
  const onTime =
    result.on_time_probability ??
    result.distribution.reduce((sum, d) => sum + (d.semesters <= planned ? d.probability : 0), 0);
  const p90 = result.p90_semesters ?? distributionQuantile(result.distribution, 0.9);
  const first = result.distribution[0]?.semesters ?? 0;
  const last = result.distribution[result.distribution.length - 1]?.semesters ?? 0;
  const byTerm = new Map(result.distribution.map((d) => [d.semesters, d.probability]));
  const bars = Array.from({ length: last - first + 1 }, (_, i) => ({ term: first + i, p: byTerm.get(first + i) ?? 0 }));
  const top = Math.max(...bars.map((b) => b.p));

  return (
    <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start">
      <div className="flex flex-col gap-4">
        <div>
          <p className="headline num">Trung bình {formatDecimal(result.expected_semesters)} kỳ</p>
          <p className="muted num">Không trượt: {planned} kỳ. P90: {p90} kỳ.</p>
        </div>
        <table className="table num">
          <tbody>
            <tr>
              <td className="muted">Khoảng tin cậy 95% của trung bình</td>
              <td className="font-semibold text-right">{formatDecimal(result.ci_low)} – {formatDecimal(result.ci_high)}</td>
            </tr>
            <tr>
              <td className="muted">Xác suất xong trong {planned} kỳ</td>
              <td className="font-semibold text-right">{percent(onTime)}</td>
            </tr>
            <tr>
              <td className="muted">Số kịch bản, seed</td>
              <td className="font-semibold text-right">{result.runs.toLocaleString('vi-VN')}, {result.seed}</td>
            </tr>
          </tbody>
        </table>
        <p className="small muted">
          {result.exact_expected_semesters === null
            ? `${result.course_count} môn: xếp lại bằng heuristic`
            : `MDP chính xác: E[H*] = ${formatDecimal(result.exact_expected_semesters)}`}
        </p>
        {result.first_action && result.first_action.length > 0 && (
          <p>
            Kỳ tới nên đăng ký (theo MDP):{' '}
            {result.first_action.map((code, i) => (
              <span key={code}>
                {i > 0 && ', '}
                <span className="code" title={code}>{code}</span>
              </span>
            ))}
          </p>
        )}
      </div>

      <figure className="min-w-0 flex flex-col gap-2">
        <figcaption className="font-medium">Phân bố số học kỳ đến khi tốt nghiệp</figcaption>
        <div className="overflow-x-auto">
          <ol className="flex items-end gap-1 h-52 min-w-fit border-b border-[var(--rule-strong)]" aria-label="Xác suất theo số học kỳ">
            {bars.map((b) => (
              <li
                key={b.term}
                tabIndex={0}
                aria-label={`${b.term} kỳ: ${percent(b.p)}`}
                className="group h-full w-12 flex flex-col items-center justify-end"
              >
                <span
                  className={`num text-[12.5px] mb-1 ${
                    b.p >= 0.05 || b.p === top ? '' : 'opacity-0 group-hover:opacity-100 group-focus:opacity-100'
                  }`}
                >
                  {percent(b.p)}
                </span>
                <span
                  className={`block w-9 rounded-t-[3px] ${b.term <= planned ? 'bg-[var(--brand)]' : 'bg-[var(--brand-line)]'}`}
                  style={{ height: b.p === 0 ? 0 : `max(2px, ${(b.p / top) * 82}%)` }}
                />
              </li>
            ))}
          </ol>
          <div className="flex gap-1 min-w-fit" aria-hidden="true">
            {bars.map((b) => (
              <span
                key={b.term}
                className={`num w-12 pt-1 text-center text-[12.5px] ${b.term === planned ? 'font-bold' : 'muted'}`}
              >
                {b.term} kỳ
              </span>
            ))}
          </div>
        </div>
      </figure>
    </div>
  );
}
