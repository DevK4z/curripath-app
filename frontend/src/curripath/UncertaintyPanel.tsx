import { useMemo, useState } from 'react';
import { AlertCircle, Dices, Loader2, Play, Plus, X } from 'lucide-react';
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
    <section className="cp-card p-4 flex flex-col gap-3" aria-labelledby="uncertainty-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="uncertainty-title" className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
          <Dices size={15} className="text-[var(--accent)]" />
          Mô phỏng rủi ro trượt môn dưới bất định (MDP / Monte Carlo)
        </h3>
        <button type="button" disabled={loading} onClick={() => void run()} className="cp-btn-primary h-8.5 px-4">
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} />}
          <span>{loading ? 'Đang mô phỏng...' : 'Chạy mô phỏng'}</span>
        </button>
      </div>
      <p className="text-[11.5px] text-[var(--text-secondary)]">
        Xác suất trượt là giả định do bạn đặt, không phải số liệu thống kê. Môn trượt phải học lại cho đến khi qua, và
        phần còn lại được xếp lại sau mỗi kỳ.
      </p>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {risks.map((r) => (
          <span
            key={r.code}
            title={names.get(r.code)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] pl-2.5 pr-1.5 py-1"
          >
            <span className="font-mono font-semibold text-[11px]">{r.code}</span>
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
              className="cp-input cp-num w-12 h-7 px-1 text-center"
            />
            <span>%</span>
            <button
              type="button"
              aria-label={`Bỏ ${r.code}`}
              onClick={() => change(() => setRisks((prev) => prev.filter((x) => x.code !== r.code)))}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <label className="inline-flex items-center gap-1.5">
          <Plus size={13} className="text-[var(--text-secondary)]" />
          <select
            value=""
            aria-label="Thêm môn khó"
            onChange={(e) => change(() => setRisks((prev) => [...prev, { code: e.target.value, text: '30' }]))}
            className="cp-select h-8 text-xs max-w-[240px]"
          >
            <option value="" disabled>
              Thêm môn khó…
            </option>
            {available.map((code) => (
              <option key={code} value={code}>
                {code} — {names.get(code) ?? ''}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
          <span>{risks.length > 0 ? 'Các môn còn lại' : 'Mọi môn'}</span>
          <input
            type="text"
            inputMode="decimal"
            value={otherText}
            onChange={(e) => change(() => setOtherText(e.target.value))}
            className="cp-input cp-num w-12 h-8 px-1 text-center"
          />
          <span>%</span>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
          <span>Số kịch bản</span>
          <select
            value={runs}
            aria-label="Số kịch bản mô phỏng"
            onChange={(e) => change(() => setRuns(Number(e.target.value)))}
            className="cp-select cp-num h-8 text-xs"
          >
            {RUN_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n.toLocaleString('vi-VN')}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
          <span>Seed</span>
          <input
            type="text"
            inputMode="numeric"
            value={seedText}
            aria-label="Seed mô phỏng"
            onChange={(e) => change(() => setSeedText(e.target.value))}
            className="cp-input cp-num w-16 h-8 px-1.5 text-center"
          />
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center gap-2.5"
        >
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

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
    <div className="cp-fade-in flex flex-col gap-4">
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11.5px] text-[var(--text-secondary)]">
        <div>
          <dt className="font-medium">Kỳ vọng số học kỳ E[H]</dt>
          <dd className="cp-num text-2xl font-bold text-[var(--text-primary)] mt-0.5">{formatDecimal(result.expected_semesters)}</dd>
          <dd className="cp-num">Không trượt: {planned} kỳ · P90: {p90} kỳ</dd>
        </div>
        <div>
          <dt className="font-medium">Khoảng tin cậy 95% của E[H]</dt>
          <dd className="cp-num text-2xl font-bold text-[var(--text-primary)] mt-0.5">
            {formatDecimal(result.ci_low)} – {formatDecimal(result.ci_high)}
          </dd>
          <dd className="cp-num">{result.runs.toLocaleString('vi-VN')} kịch bản, seed {result.seed}</dd>
        </div>
        <div>
          <dt className="font-medium">Xác suất xong trong {planned} kỳ</dt>
          <dd className="cp-num text-2xl font-bold text-[var(--text-primary)] mt-0.5">{percent(onTime)}</dd>
          <dd>
            {result.exact_expected_semesters === null
              ? `${result.course_count} môn: xếp lại bằng heuristic`
              : `MDP chính xác: E[H*] = ${formatDecimal(result.exact_expected_semesters)}`}
          </dd>
        </div>
      </dl>

      {result.first_action && result.first_action.length > 0 && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-[11.5px] flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-[var(--text-secondary)]">Chính sách tối ưu kỳ tới (MDP):</span>
          {result.first_action.map((code) => (
            <span
              key={code}
              className="font-mono font-semibold text-[11px] px-2 py-0.5 rounded bg-[var(--cp-accent-soft)] text-[var(--accent)]"
            >
              {code}
            </span>
          ))}
        </div>
      )}

      <figure className="flex flex-col gap-1.5">
        <figcaption className="text-[11.5px] font-medium text-[var(--text-primary)]">
          Phân bố số học kỳ đến khi tốt nghiệp
        </figcaption>
        <div className="overflow-x-auto">
          <ol className="flex items-end gap-1 h-44 min-w-fit border-b border-[var(--border)]" aria-label="Xác suất theo số học kỳ">
            {bars.map((b) => (
              <li
                key={b.term}
                tabIndex={0}
                aria-label={`${b.term} kỳ: ${percent(b.p)}`}
                className="group relative h-full w-11 flex flex-col items-center justify-end outline-none"
              >
                <span
                  className={`cp-num text-[10px] mb-1 text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] group-focus:text-[var(--text-primary)] ${
                    b.p >= 0.05 || b.p === top ? '' : 'opacity-0 group-hover:opacity-100 group-focus:opacity-100'
                  }`}
                >
                  {percent(b.p)}
                </span>
                <span
                  className="block w-6 rounded-t bg-[var(--accent)] group-hover:opacity-80"
                  style={{ height: b.p === 0 ? 0 : `max(2px, ${(b.p / top) * 82}%)` }}
                />
              </li>
            ))}
          </ol>
          <div className="flex gap-1 min-w-fit" aria-hidden="true">
            {bars.map((b) => (
              <span
                key={b.term}
                className={`cp-num w-11 pt-1 text-center text-[11px] ${
                  b.term === planned ? 'font-bold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                }`}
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
