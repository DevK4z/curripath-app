import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import { ArrowRight, Compass, Sparkles } from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ElectivesResponse,
} from './client';

interface CareerTabProps {
  active: boolean;
  curriculum: CurriculumDetail | null;
  passed: string[];
  theme: 'dark' | 'light';
  onSendToPlanner: (courses: string[]) => void;
}

const CAREER_PRESETS: Array<{ label: string; skills: string[] }> = [
  { label: 'AI / Machine Learning', skills: ['deep_learning', 'nlp', 'computer_vision', 'ml'] },
  { label: 'Cloud / Backend Systems', skills: ['cloud', 'docker', 'devops', 'distributed_systems'] },
  { label: 'Robotics / Embedded', skills: ['robotics', 'ros', 'iot', 'computer_vision'] },
];

export function CareerTab({ active, curriculum, passed, theme, onSendToPlanner }: CareerTabProps) {
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [electivesOnly, setElectivesOnly] = useState(true);
  const [result, setResult] = useState<ElectivesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Gợi ý tính theo bảng điểm cũ không còn đúng.
  useEffect(() => { setResult(null); }, [passed, electivesOnly]);
  const graphRef = useRef<HTMLDivElement | null>(null);

  const electiveSkillSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of curriculum?.courses ?? []) {
      if (!electivesOnly || c.elective_group) {
        for (const sk of c.skills) s.add(sk);
      }
    }
    return Array.from(s).sort();
  }, [curriculum, electivesOnly]);

  function toggleSkill(sk: string) {
    setSelectedSkills((prev) =>
      prev.includes(sk) ? prev.filter((x) => x !== sk) : [...prev, sk],
    );
  }

  async function handleRecommend(skillsOverride?: string[]) {
    if (!curriculum) return;
    const targets = skillsOverride ?? selectedSkills;
    if (targets.length === 0) {
      setError('Vui lòng chọn ít nhất một kỹ năng mục tiêu K*.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.electives(curriculum.id, {
        target_skills: targets,
        passed,
        electives_only: electivesOnly,
        custom_csv: curriculum.id === 'custom' ? curriculum.csv_content : null,
        custom_name: curriculum.name,
        custom_institution: curriculum.institution,
      });
      setResult(res);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  // Render Course-Skill Bipartite Graph with Cytoscape.js (F4)
  useEffect(() => {
    const el = graphRef.current;
    if (!el || !result || !active) return;
    const isDark = theme === 'dark';

    const courses = Array.from(new Set(result.bipartite_edges.map((e) => e.course)));
    const skills = Array.from(new Set(result.bipartite_edges.map((e) => e.skill)));
    const exactSet = new Set(result.exact.selected_courses);

    const elements: cytoscape.ElementDefinition[] = [];
    courses.forEach((code, idx) => {
      elements.push({
        data: {
          id: `c_${code}`,
          label: code,
          kind: exactSet.has(code) ? 'course_selected' : 'course',
        },
        position: { x: 0, y: idx * 64 },
      });
    });
    skills.forEach((sk, idx) => {
      elements.push({
        data: { id: `s_${sk}`, label: sk, kind: 'skill' },
        position: { x: 280, y: idx * 64 },
      });
    });
    result.bipartite_edges.forEach((e, idx) => {
      elements.push({
        data: {
          id: `be_${idx}`,
          source: `c_${e.course}`,
          target: `s_${e.skill}`,
          selected: e.selected ? 'yes' : 'no',
        },
      });
    });

    const cy = cytoscape({
      container: el,
      elements,
      layout: { name: 'preset', fit: true, padding: 28 },
      minZoom: 0.3,
      maxZoom: 2.2,
      style: [
        {
          selector: 'node[kind = "course"]',
          style: {
            shape: 'round-rectangle',
            width: 112,
            height: 36,
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': 11,
            'background-color': isDark ? '#19233a' : '#f1f5f9',
            'border-color': isDark ? '#334155' : '#94a3b8',
            'border-width': 1.5,
            color: isDark ? '#a5b2cb' : '#334155',
          },
        },
        {
          selector: 'node[kind = "course_selected"]',
          style: {
            shape: 'round-rectangle',
            width: 116,
            height: 38,
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': 11,
            'font-weight': 700,
            'background-color': isDark ? '#312e81' : '#e0e7ff',
            'border-color': '#6557d9',
            'border-width': 2.5,
            color: isDark ? '#e0e7ff' : '#312e81',
          },
        },
        {
          selector: 'node[kind = "skill"]',
          style: {
            shape: 'ellipse',
            width: 120,
            height: 34,
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': 10.5,
            'font-weight': 600,
            'background-color': isDark ? '#14532d' : '#dcfce7',
            'border-color': '#22c55e',
            'border-width': 1.5,
            color: isDark ? '#bbf7d0' : '#14532d',
          },
        },
        {
          selector: 'edge[selected = "no"]',
          style: {
            width: 1.2,
            'line-color': isDark ? '#334155' : '#cbd5e1',
            opacity: 0.45,
          },
        },
        {
          selector: 'edge[selected = "yes"]',
          style: {
            width: 2.6,
            'line-color': '#6557d9',
            'target-arrow-shape': 'triangle',
            'target-arrow-color': '#6557d9',
          },
        },
      ],
    });

    return () => cy.destroy();
  }, [result, theme, active]);

  const ratio =
    result && result.exact.total_credits > 0
      ? (result.greedy.total_credits / result.exact.total_credits).toFixed(2)
      : '1.00';

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[440px_1fr] gap-3 p-3 overflow-y-auto lg:overflow-hidden">
      <aside className="workspace-pane flex flex-col min-h-0">
        <div className="editor-toolbar justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Compass size={14} className="text-[var(--accent)]" />
            <span>Gợi ý tự chọn theo kỹ năng nghề nghiệp (F4 · T6)</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={electivesOnly}
              onChange={(e) => setElectivesOnly(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>Chỉ môn tự chọn</span>
          </label>
        </div>

        <div className="p-3.5 overflow-y-auto flex-1 flex flex-col gap-3">
          <div>
            <div className="text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Bộ kỹ năng định hướng nhanh:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CAREER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    const available = p.skills.filter((s) => electiveSkillSet.includes(s));
                    const picked = available.length > 0 ? available : p.skills;
                    setSelectedSkills(picked);
                    void handleRecommend(picked);
                  }}
                  className="viz-tool text-[11px]"
                >
                  <Sparkles size={12} className="text-[var(--accent)]" />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Chọn tập kỹ năng mục tiêu K* ({selectedSkills.length} đã chọn):
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-2 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)]">
              {electiveSkillSet.map((sk) => {
                const active = selectedSkills.includes(sk);
                return (
                  <button
                    key={sk}
                    type="button"
                    onClick={() => toggleSkill(sk)}
                    className={`px-2 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-white dark:text-[#101127] border-[var(--accent)]'
                        : 'bg-[var(--bg-panel)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]'
                    }`}
                  >
                    {sk}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={loading || !curriculum}
            onClick={() => void handleRecommend()}
            className="run-button w-full"
          >
            {loading ? 'Đang giải Weighted Set Cover...' : 'Tìm tập môn tự chọn tối ưu'}
          </button>

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-400">
              {error}
            </div>
          )}

          {result && (
            <div className="flex flex-col gap-3">
              {/* Greedy vs Exact comparison table */}
              <div className="rounded-lg border border-[var(--border)] overflow-hidden text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border)]">
                      <th className="p-2">Thuật toán (T6)</th>
                      <th className="p-2">Môn gợi ý</th>
                      <th className="p-2 text-right">Tổng TC</th>
                      <th className="p-2 text-right">ms</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[var(--border)]">
                      <td className="p-2 font-medium">Chvátal Greedy</td>
                      <td className="p-2 font-mono text-[11px]">
                        {result.greedy.selected_courses.join(', ') || '—'}
                      </td>
                      <td className="p-2 text-right font-mono">{result.greedy.total_credits}</td>
                      <td className="p-2 text-right font-mono">{result.greedy.runtime_ms.toFixed(1)}</td>
                    </tr>
                    <tr className="bg-[var(--accent)]/10">
                      <td className="p-2 font-semibold text-[var(--accent)]">Quy hoạch nguyên</td>
                      <td className="p-2 font-mono font-semibold text-[11px]">
                        {result.exact.selected_courses.join(', ') || '—'}
                      </td>
                      <td className="p-2 text-right font-mono font-bold">{result.exact.total_credits}</td>
                      <td className="p-2 text-right font-mono">{result.exact.runtime_ms.toFixed(1)}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] bg-[var(--bg-secondary)]/50">
                  Tham lam / tối ưu = <b>{ratio}×</b>
                  {result.exact.lp_bound != null && ` · Cận LP = ${result.exact.lp_bound.toFixed(2)} TC`} · LB = {result.exact.lb} TC · Gap ={' '}
                  {result.exact.gap != null ? `${(result.exact.gap * 100).toFixed(1)}%` : '0%'}
                </div>
              </div>

              {result.exact.uncoverable_skills.length > 0 && (
                <div className="notice-amber rounded-lg p-2.5 text-xs">
                  <b>Kỹ năng chưa có học phần phủ:</b> {result.exact.uncoverable_skills.join(', ')}
                </div>
              )}

              {result.missing_prerequisites.length > 0 && (
                <div className="rounded-lg border border-blue-500/40 bg-blue-500/10 p-2.5 text-xs">
                  <b className="text-blue-400">Lưu ý tiên quyết cần học trước:</b>{' '}
                  <span className="font-mono">{result.missing_prerequisites.join(' → ')}</span>
                </div>
              )}

              {result.exact.selected_courses.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSendToPlanner(result.exact.selected_courses)}
                  className="run-button w-full"
                >
                  <span>Đưa {result.exact.selected_courses.length} môn vào Lộ trình (F3)</span>
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right panel: Bipartite Course-Skill Graph */}
      <section className="workspace-pane flex flex-col min-h-0">
        <div className="editor-toolbar justify-between">
          <span className="text-xs font-semibold">Đồ thị hai phía Học phần ↔ Kỹ năng (F4)</span>
          <span className="text-[11px] text-[var(--text-secondary)]">
            Cột trái: Học phần · Cột phải: Kỹ năng K* · Đậm: Nghiệm tối ưu
          </span>
        </div>
        {result && result.bipartite_edges.length > 0 ? (
          <div ref={graphRef} className="flex-1 min-h-[380px] w-full bg-[var(--bg-primary)]" />
        ) : (
          <div className="empty-workspace">
            <div className="empty-icon">
              <Compass size={30} />
            </div>
            <h3>Biểu đồ phủ kỹ năng hai phía</h3>
            <p>
              Chọn bộ kỹ năng nghề nghiệp bên trái để xem đồ thị liên kết giữa học phần tự chọn và kỹ
              năng đầu ra.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
