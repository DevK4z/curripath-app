import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Info,
  Loader2,
  Maximize2,
  Network,
  Search,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ElectivesResponse,
} from './client';
import { formatSkill, truncateLabel } from './formatters';

interface CareerTabProps {
  active: boolean;
  curriculum: CurriculumDetail | null;
  passed: string[];
  theme: 'dark' | 'light';
  onSendToPlanner: (courses: string[]) => void;
}

const CAREER_PRESETS: Array<{ label: string; skills: string[] }> = [
  { label: 'AI / Machine Learning', skills: ['deep_learning', 'nlp', 'computer_vision', 'ml'] },
  { label: 'Cloud / Backend', skills: ['cloud', 'docker', 'devops', 'distributed_systems'] },
  { label: 'Robotics / Embedded', skills: ['robotics', 'ros', 'iot', 'computer_vision'] },
];

export function CareerTab({ active, curriculum, passed, theme, onSendToPlanner }: CareerTabProps) {
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [skillQuery, setSkillQuery] = useState('');
  const [electivesOnly, setElectivesOnly] = useState(true);
  const [result, setResult] = useState<ElectivesResponse | null>(null);
  const [showCompare, setShowCompare] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'controls' | 'graph'>('controls');
  const [hoveredNode, setHoveredNode] = useState<{ kind: 'course' | 'skill'; id: string } | null>(null);

  const graphRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);

  useEffect(() => {
    setResult(null);
    setHoveredNode(null);
  }, [passed, electivesOnly]);

  const courseMap = useMemo(
    () => new Map((curriculum?.courses ?? []).map((c) => [c.code, c])),
    [curriculum?.courses],
  );

  const electiveSkillSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of curriculum?.courses ?? []) {
      if (!electivesOnly || c.elective_group) {
        for (const sk of c.skills) s.add(sk);
      }
    }
    return Array.from(s).sort((a, b) => formatSkill(a).localeCompare(formatSkill(b)));
  }, [curriculum, electivesOnly]);

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return electiveSkillSet;
    return electiveSkillSet.filter(
      (sk) => sk.toLowerCase().includes(q) || formatSkill(sk).toLowerCase().includes(q),
    );
  }, [electiveSkillSet, skillQuery]);

  function toggleSkill(sk: string) {
    setSelectedSkills((prev) =>
      prev.includes(sk) ? prev.filter((x) => x !== sk) : [...prev, sk],
    );
  }

  async function handleRecommend(skillsOverride?: string[]) {
    if (!curriculum) return;
    const targets = skillsOverride ?? selectedSkills;
    if (targets.length === 0) {
      setError('Vui lòng chọn ít nhất một kỹ năng mục tiêu.');
      return;
    }
    setLoading(true);
    setError(null);
    setHoveredNode(null);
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

  // Render Course-Skill Bipartite Graph with Cytoscape.js
  useEffect(() => {
    const el = graphRef.current;
    if (!el || !result || !active) return;
    const isDark = theme === 'dark';

    const courses = Array.from(new Set(result.bipartite_edges.map((e) => e.course)));
    const skills = Array.from(new Set(result.bipartite_edges.map((e) => e.skill)));
    const exactSet = new Set(result.exact.selected_courses);

    // Sort selected courses first for cleaner visual hierarchy
    courses.sort((a, b) => Number(exactSet.has(b)) - Number(exactSet.has(a)) || a.localeCompare(b));

    const rowGap = 62;
    const courseOffsetY = ((courses.length - 1) * rowGap) / 2;
    const skillOffsetY = ((skills.length - 1) * rowGap) / 2;

    const elements: cytoscape.ElementDefinition[] = [];
    courses.forEach((code, idx) => {
      const c = courseMap.get(code);
      elements.push({
        data: {
          id: `c_${code}`,
          rawId: code,
          label: c ? `${code}\n${truncateLabel(c.name, 19)}` : code,
          kind: exactSet.has(code) ? 'course_selected' : 'course',
        },
        position: { x: 0, y: idx * rowGap - courseOffsetY },
      });
    });
    skills.forEach((sk, idx) => {
      elements.push({
        data: {
          id: `s_${sk}`,
          rawId: sk,
          label: formatSkill(sk),
          kind: 'skill',
        },
        position: { x: 320, y: idx * rowGap - skillOffsetY },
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
      layout: { name: 'preset', fit: true, padding: 36 },
      minZoom: 0.3,
      maxZoom: 2.2,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node[kind = "course"]',
          style: {
            shape: 'round-rectangle',
            width: 146,
            height: 44,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            'font-size': 10,
            'line-height': 1.3,
            'background-color': isDark ? '#162036' : '#ffffff',
            'border-color': isDark ? '#334155' : '#cbd5e1',
            'border-width': 1.5,
            color: isDark ? '#94a3b8' : '#475569',
            'transition-property': 'opacity, border-color, border-width',
            'transition-duration': 140,
          },
        },
        {
          selector: 'node[kind = "course_selected"]',
          style: {
            shape: 'round-rectangle',
            width: 152,
            height: 46,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            'font-size': 10,
            'font-weight': 700,
            'line-height': 1.3,
            'background-color': isDark ? '#2e2a6e' : '#eef2ff',
            'border-color': isDark ? '#a398ff' : '#6557d9',
            'border-width': 2.5,
            color: isDark ? '#ede9fe' : '#312e81',
            'transition-property': 'opacity, border-color, border-width',
            'transition-duration': 140,
          },
        },
        {
          selector: 'node[kind = "skill"]',
          style: {
            shape: 'round-rectangle',
            width: 144,
            height: 36,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-max-width': '130px',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            'font-size': 10.5,
            'font-weight': 600,
            'background-color': isDark ? '#0f3d24' : '#dcfce7',
            'border-color': isDark ? '#22c55e' : '#16a34a',
            'border-width': 1.6,
            color: isDark ? '#bbf7d0' : '#14532d',
            'transition-property': 'opacity, border-color, border-width',
            'transition-duration': 140,
          },
        },
        {
          selector: 'edge[selected = "no"]',
          style: {
            width: 1.2,
            'curve-style': 'bezier',
            'line-color': isDark ? '#334155' : '#cbd5e1',
            opacity: 0.45,
          },
        },
        {
          selector: 'edge[selected = "yes"]',
          style: {
            width: 2.5,
            'curve-style': 'bezier',
            'line-color': isDark ? '#a398ff' : '#6557d9',
            'target-arrow-shape': 'triangle',
            'target-arrow-color': isDark ? '#a398ff' : '#6557d9',
            'arrow-scale': 0.8,
          },
        },
        {
          selector: '.bp-faded',
          style: { opacity: 0.16 },
        },
        {
          selector: 'edge.bp-hl',
          style: { width: 3.2, opacity: 1 },
        },
      ],
    });

    cy.on('mouseover', 'node', (evt) => {
      el.style.cursor = 'pointer';
      const node = evt.target;
      const hood = node.closedNeighborhood();
      cy.batch(() => {
        cy.elements().not(hood).addClass('bp-faded');
        hood.edges().addClass('bp-hl');
      });
      const kind = String(node.data('kind')).startsWith('course') ? 'course' : 'skill';
      setHoveredNode({ kind, id: String(node.data('rawId')) });
    });

    cy.on('mouseout', 'node', () => {
      el.style.cursor = '';
      cy.elements().removeClass('bp-faded bp-hl');
      setHoveredNode(null);
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [result, theme, active, courseMap]);

  const ratio =
    result && result.exact.total_credits > 0
      ? (result.greedy.total_credits / result.exact.total_credits).toFixed(2)
      : '1.00';

  const selectedSkillSet = useMemo(() => new Set(selectedSkills), [selectedSkills]);

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
      {/* Mobile switcher */}
      <div className="lg:hidden flex justify-center shrink-0">
        <div className="cp-segment w-full grid grid-cols-2">
          <button
            type="button"
            aria-pressed={mobilePane === 'controls'}
            onClick={() => setMobilePane('controls')}
          >
            <Compass size={14} />
            <span>Kỹ năng &amp; Gợi ý</span>
          </button>
          <button
            type="button"
            aria-pressed={mobilePane === 'graph'}
            onClick={() => setMobilePane('graph')}
          >
            <Network size={14} />
            <span>Đồ thị liên kết</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[440px_1fr] gap-3 overflow-hidden">
        {/* Left sidebar */}
        <aside className={`cp-pane ${mobilePane === 'graph' ? 'hidden lg:flex' : 'flex'}`}>
          <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
              <Compass size={15} className="text-[var(--accent)]" />
              <span>Gợi ý môn theo kỹ năng</span>
            </div>
            <button
              type="button"
              aria-pressed={electivesOnly}
              onClick={() => setElectivesOnly((v) => !v)}
              className="cp-btn-secondary h-7 px-2.5 text-[11px]"
            >
              {electivesOnly && <Check size={12} />}
              <span>Chỉ môn tự chọn</span>
            </button>
          </div>

          <div className="p-3.5 overflow-y-auto flex-1 flex flex-col gap-4">
            {/* Presets */}
            <div>
              <div className="text-[11.5px] font-semibold text-[var(--text-secondary)] mb-2">
                Định hướng nhanh
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAREER_PRESETS.map((p) => {
                  const available = p.skills.filter((s) => electiveSkillSet.includes(s));
                  const picked = available.length > 0 ? available : p.skills;
                  const isActive =
                    picked.length === selectedSkills.length &&
                    picked.every((s) => selectedSkillSet.has(s));
                  return (
                    <button
                      key={p.label}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setSelectedSkills(picked);
                        void handleRecommend(picked);
                      }}
                      className="cp-btn-secondary h-8 text-[11.5px] rounded-full"
                    >
                      <Sparkles size={12} className="text-[var(--accent)]" />
                      <span>{p.label}</span>
                      {available.length > 0 && (
                        <span className="cp-num text-[10px] opacity-65">({available.length})</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Skill picker */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="font-semibold text-[var(--text-secondary)]">
                  Chọn kỹ năng mục tiêu{' '}
                  <span className="cp-num text-[var(--accent)]">({selectedSkills.length} đã chọn)</span>
                </span>
                {selectedSkills.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSkills([]);
                      setResult(null);
                    }}
                    className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2"
                  >
                    Bỏ chọn
                  </button>
                )}
              </div>

              {electiveSkillSet.length > 10 && (
                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none"
                  />
                  <input
                    type="text"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="Lọc kỹ năng..."
                    className="cp-input w-full h-8 pl-8 pr-7 text-xs"
                  />
                  {skillQuery && (
                    <button
                      type="button"
                      onClick={() => setSkillQuery('')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      aria-label="Xóa từ khóa kỹ năng"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto p-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-primary)]">
                {filteredSkills.length === 0 ? (
                  <span className="text-[11px] text-[var(--text-secondary)] py-2 w-full text-center">
                    {electiveSkillSet.length === 0
                      ? 'Chương trình này chưa gắn nhãn kỹ năng cho môn học.'
                      : 'Không tìm thấy kỹ năng phù hợp.'}
                  </span>
                ) : (
                  filteredSkills.map((sk) => {
                    const isSelected = selectedSkillSet.has(sk);
                    return (
                      <button
                        key={sk}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => toggleSkill(sk)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent)] text-white dark:text-[#0b1020] border-[var(--accent)] shadow-xs'
                            : 'bg-[var(--bg-panel)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--cp-accent-border)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {isSelected && <Check size={11} strokeWidth={2.6} />}
                        <span>{formatSkill(sk)}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={loading || !curriculum}
              onClick={() => void handleRecommend()}
              className="cp-btn-primary w-full h-9.5 text-xs"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              <span>{loading ? 'Đang tìm tập môn tối ưu...' : 'Tìm tập môn tối ưu'}</span>
            </button>

            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Results */}
            {result && (
              <div className="cp-slide-up flex flex-col gap-3 pt-1 border-t border-[var(--border)]">
                {/* Recommended courses */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                      <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                      Đề xuất tối ưu
                    </span>
                    <span className="cp-num text-[11.5px] font-semibold text-[var(--accent)]">
                      {result.exact.selected_courses.length} môn · {result.exact.total_credits} TC
                    </span>
                  </div>

                  {result.exact.selected_courses.length === 0 ? (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3 text-xs text-[var(--text-secondary)]">
                      Bạn đã tích lũy đủ các kỹ năng này hoặc không có môn nào phủ được thêm.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {result.exact.selected_courses.map((code) => {
                        const c = courseMap.get(code);
                        const coveredByCourse = (c?.skills ?? []).filter((sk) =>
                          selectedSkillSet.has(sk),
                        );
                        return (
                          <div
                            key={code}
                            className="rounded-xl border border-[var(--cp-accent-border)] bg-[var(--cp-accent-soft)] p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-[var(--accent)]">{code}</span>
                              <span className="cp-num text-[11px] font-medium text-[var(--text-secondary)]">
                                {c?.credits ?? 0} TC
                              </span>
                            </div>
                            <div className="font-medium text-[var(--text-primary)] mt-0.5 leading-snug">
                              {c?.name ?? code}
                            </div>
                            {coveredByCourse.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {coveredByCourse.map((sk) => (
                                  <span
                                    key={sk}
                                    className="px-1.5 py-px rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25"
                                  >
                                    {formatSkill(sk)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {result.exact.selected_courses.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSendToPlanner(result.exact.selected_courses)}
                    className="cp-btn-primary w-full h-9 text-xs"
                  >
                    <span>Đưa {result.exact.selected_courses.length} môn vào Lập lộ trình</span>
                    <ArrowRight size={14} />
                  </button>
                )}

                {result.exact.uncoverable_skills.length > 0 && (
                  <div className="notice-amber rounded-xl p-2.5 text-xs flex items-start gap-2">
                    <Info size={14} className="shrink-0 mt-0.5" />
                    <div>
                      <b>Kỹ năng chưa có môn phủ:</b>{' '}
                      {result.exact.uncoverable_skills.map(formatSkill).join(', ')}
                    </div>
                  </div>
                )}

                {result.missing_prerequisites.length > 0 && (
                  <div className="rounded-xl border border-blue-500/35 bg-blue-500/10 p-2.5 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2">
                    <Info size={14} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                    <div>
                      <b className="text-blue-700 dark:text-blue-300">Cần học tiên quyết trước:</b>{' '}
                      {result.missing_prerequisites
                        .map((code) => {
                          const c = courseMap.get(code);
                          return c ? `${code} (${truncateLabel(c.name, 26)})` : code;
                        })
                        .join(', ')}
                    </div>
                  </div>
                )}

                {/* Collapsible technical comparison */}
                <div className="rounded-xl border border-[var(--border)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCompare((v) => !v)}
                    className="w-full px-3 py-2 bg-[var(--bg-secondary)]/60 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <span>So sánh thuật toán (Tham lam vs Tối ưu · {ratio}×)</span>
                    {showCompare ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  {showCompare && (
                    <div className="text-xs border-t border-[var(--border)]">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg-secondary)]/35 border-b border-[var(--border)] text-[11px] text-[var(--text-secondary)]">
                            <th className="p-2">Thuật toán</th>
                            <th className="p-2">Môn chọn</th>
                            <th className="p-2 text-right">TC</th>
                            <th className="p-2 text-right">ms</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-b border-[var(--border)]">
                            <td className="p-2 font-medium">Chvátal Greedy</td>
                            <td className="p-2 font-mono text-[10.5px]">
                              {result.greedy.selected_courses.join(', ') || '—'}
                            </td>
                            <td className="p-2 text-right font-mono cp-num">{result.greedy.total_credits}</td>
                            <td className="p-2 text-right font-mono cp-num">{result.greedy.runtime_ms.toFixed(1)}</td>
                          </tr>
                          <tr className="bg-[var(--cp-accent-soft)]">
                            <td className="p-2 font-semibold text-[var(--accent)]">Quy hoạch nguyên</td>
                            <td className="p-2 font-mono font-semibold text-[10.5px]">
                              {result.exact.selected_courses.join(', ') || '—'}
                            </td>
                            <td className="p-2 text-right font-mono font-bold cp-num">{result.exact.total_credits}</td>
                            <td className="p-2 text-right font-mono cp-num">{result.exact.runtime_ms.toFixed(1)}</td>
                          </tr>
                        </tbody>
                      </table>
                      <div className="px-2.5 py-1.5 text-[10.5px] font-mono text-[var(--text-secondary)] bg-[var(--bg-secondary)]/35 cp-num">
                        {result.exact.lp_bound != null && `LP = ${result.exact.lp_bound.toFixed(2)} TC · `}
                        LB = {result.exact.lb} TC · Gap ={' '}
                        {result.exact.gap != null ? `${(result.exact.gap * 100).toFixed(1)}%` : '0%'}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Right panel: Bipartite Course-Skill Graph */}
        <section className={`cp-pane relative ${mobilePane === 'controls' ? 'hidden lg:flex' : 'flex'}`}>
          <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2 flex-wrap shrink-0">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Liên kết Học phần ↔ Kỹ năng
            </span>
            <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[var(--accent)] inline-block" /> Đề xuất tối ưu
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Kỹ năng mục tiêu
              </span>
            </div>
          </div>

          {result && result.bipartite_edges.length > 0 ? (
            <div className="relative flex-1 min-h-[380px] w-full overflow-hidden">
              <div ref={graphRef} className="cp-canvas h-full w-full" />

              {hoveredNode && (
                <div className="cp-fade-in pointer-events-none absolute left-3 bottom-3 cp-float-bar rounded-xl px-3 py-2 text-xs max-w-[70%]">
                  {hoveredNode.kind === 'course' ? (
                    <>
                      <span className="font-mono font-bold text-[var(--accent)]">{hoveredNode.id}</span>
                      {' — '}
                      <span className="font-medium text-[var(--text-primary)]">
                        {courseMap.get(hoveredNode.id)?.name ?? hoveredNode.id}
                      </span>
                      <span className="cp-num text-[var(--text-secondary)]">
                        {' '}({courseMap.get(hoveredNode.id)?.credits ?? 0} TC)
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[var(--text-secondary)]">Kỹ năng: </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        {formatSkill(hoveredNode.id)}
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="absolute right-3 bottom-3 cp-float-bar rounded-xl p-1 flex items-center gap-0.5 z-10">
                <button
                  type="button"
                  className="w-7 h-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                  onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.2)}
                  title="Phóng to"
                  aria-label="Phóng to"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  type="button"
                  className="w-7 h-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                  onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.82)}
                  title="Thu nhỏ"
                  aria-label="Thu nhỏ"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="w-px h-4 bg-[var(--border)] mx-0.5" aria-hidden="true" />
                <button
                  type="button"
                  className="h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                  onClick={() => cyRef.current?.animate({ fit: { eles: cyRef.current.elements(), padding: 36 }, duration: 200 })}
                  title="Vừa khung nhìn"
                >
                  <Maximize2 size={12} />
                  <span>Vừa khung</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="empty-workspace">
              <div className="empty-icon">
                <Compass size={28} />
              </div>
              <h3>Biểu đồ phủ kỹ năng hai phía</h3>
              <p>
                Chọn một định hướng nhanh hoặc các kỹ năng mục tiêu bên trái để xem tập học phần giúp bạn
                đạt đủ kỹ năng với ít tín chỉ nhất.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
