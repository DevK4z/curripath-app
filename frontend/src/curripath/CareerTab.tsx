import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import { ArrowRight, Search, X } from 'lucide-react';
import { fitWhenShown, GraphTools } from '../components/GraphTools';
import { Note, Toggle } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type ElectivesResponse,
} from './client';
import { formatSkill, truncateLabel } from './formatters';
import { GRAPH_COLORS, GRAPH_FONT } from './graphTheme';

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
    const color = GRAPH_COLORS[theme];

    const courses = Array.from(new Set(result.bipartite_edges.map((e) => e.course)));
    const skills = Array.from(new Set(result.bipartite_edges.map((e) => e.skill)));
    const exactSet = new Set(result.exact.selected_courses);

    // Sort selected courses first for cleaner visual hierarchy
    courses.sort((a, b) => Number(exactSet.has(b)) - Number(exactSet.has(a)) || a.localeCompare(b));

    const rowGap = 58;
    const courseOffsetY = ((courses.length - 1) * rowGap) / 2;
    const skillOffsetY = ((skills.length - 1) * rowGap) / 2;

    const elements: cytoscape.ElementDefinition[] = [];
    courses.forEach((code, idx) => {
      const c = courseMap.get(code);
      elements.push({
        data: {
          id: `c_${code}`,
          rawId: code,
          label: c ? truncateLabel(c.name, 44) : code,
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
      autoungrabify: true,
      layout: { name: 'preset', fit: false },
      minZoom: 0.3,
      maxZoom: 2.2,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            shape: 'round-rectangle',
            'corner-radius': '4',
            width: 176,
            height: 44,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-max-width': '164px',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': GRAPH_FONT,
            'font-size': 13,
            'font-weight': 500,
            'line-height': 1.15,
            'background-color': color.paper,
            'border-color': color.faint,
            'border-width': 1.5,
            color: color.soft,
            'transition-property': 'opacity',
            'transition-duration': 120,
          },
        },
        {
          selector: 'node[kind = "course_selected"]',
          style: { 'background-color': color.done, 'border-color': color.done, color: color.onDone, 'font-weight': 600 },
        },
        {
          selector: 'node[kind = "skill"]',
          style: { width: 150, height: 34, 'background-color': color.preTint, 'border-color': color.pre, color: color.ink },
        },
        {
          selector: 'edge',
          style: {
            width: 1.3,
            'curve-style': 'straight',
            'source-endpoint': '50% 0',
            'target-endpoint': '-50% 0',
            'line-color': color.faint,
          },
        },
        {
          selector: 'edge[selected = "yes"]',
          style: { width: 2.6, 'line-color': color.open },
        },
        { selector: '.bp-faded', style: { opacity: 0.18 } },
        { selector: 'edge.bp-hl', style: { width: 3.2, opacity: 1 } },
      ],
    });
    const stopFit = fitWhenShown(cy, el);
    let disposed = false;
    void document.fonts?.load(`500 13px ${GRAPH_FONT}`, 'Tiếng Việt').then(() => {
      if (!disposed) cy.style().update();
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
      disposed = true;
      stopFit();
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
    <>
      <div className="pane-switch">
        <button type="button" aria-pressed={mobilePane === 'controls'} onClick={() => setMobilePane('controls')}>
          Chọn kỹ năng
        </button>
        <button type="button" aria-pressed={mobilePane === 'graph'} onClick={() => setMobilePane('graph')}>
          Sơ đồ môn và kỹ năng
        </button>
      </div>

      <div className="split" data-pane={mobilePane === 'controls' ? 'side' : 'main'}>
        <aside className="split-side overflow-y-auto">
          <div className="px-5 py-4 flex flex-col gap-5">
            <div>
              <h2 className="title">Bạn muốn theo hướng nào?</h2>
              <div className="flex flex-wrap gap-2 mt-2">
                {CAREER_PRESETS.map((p) => {
                  const available = p.skills.filter((s) => electiveSkillSet.includes(s));
                  const picked = available.length > 0 ? available : p.skills;
                  const isActive =
                    picked.length === selectedSkills.length && picked.every((s) => selectedSkillSet.has(s));
                  return (
                    <button
                      key={p.label}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setSelectedSkills(picked);
                        void handleRecommend(picked);
                      }}
                      className="chip h-9 px-3 font-medium"
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="title">Hoặc tự chọn kỹ năng</h2>
                {selectedSkills.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSkills([]);
                      setResult(null);
                    }}
                    className="link num"
                  >
                    Bỏ chọn {selectedSkills.length}
                  </button>
                )}
              </div>
              {electiveSkillSet.length > 10 && (
                <div className="search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="text"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="Lọc kỹ năng"
                    aria-label="Lọc kỹ năng"
                    className="field"
                  />
                  {skillQuery && (
                    <button type="button" onClick={() => setSkillQuery('')} className="icon-btn" aria-label="Xóa từ khóa kỹ năng">
                      <X size={15} />
                    </button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto py-1">
                {filteredSkills.length === 0 ? (
                  <p className="muted small">
                    {electiveSkillSet.length === 0
                      ? 'Chương trình này chưa gắn nhãn kỹ năng cho môn học.'
                      : 'Không có kỹ năng nào khớp.'}
                  </p>
                ) : (
                  filteredSkills.map((sk) => (
                    <button
                      key={sk}
                      type="button"
                      aria-pressed={selectedSkillSet.has(sk)}
                      onClick={() => toggleSkill(sk)}
                      className="chip"
                    >
                      {formatSkill(sk)}
                    </button>
                  ))
                )}
              </div>
              <Toggle pressed={electivesOnly} onToggle={() => setElectivesOnly((v) => !v)}>Chỉ xét môn tự chọn</Toggle>
              <button
                type="button"
                disabled={loading || !curriculum}
                onClick={() => void handleRecommend()}
                className={`btn h-10 ${result ? '' : 'btn-main'}`}
              >
                {loading ? 'Đang tính…' : 'Tìm tập môn tối ưu'}
              </button>
            </div>

            {error && <Note kind="error">{error}</Note>}

            {result && (
              <section className="section pt-4 flex flex-col gap-3" aria-label="Môn nên học">
                {result.exact.selected_courses.length === 0 ? (
                  <p>Bạn đã có đủ các kỹ năng này, hoặc không còn môn nào dạy thêm.</p>
                ) : (
                  <>
                    <h2 className="headline num">
                      Học {result.exact.selected_courses.length} môn, {result.exact.total_credits} tín chỉ
                    </h2>
                    <ul className="flex flex-col">
                      {result.exact.selected_courses.map((code) => {
                        const c = courseMap.get(code);
                        const covered = (c?.skills ?? []).filter((sk) => selectedSkillSet.has(sk));
                        return (
                          <li key={code} className="py-2 border-b border-[var(--rule)] leading-snug">
                            <span className="flex justify-between gap-3">
                              <b className="font-semibold">{c?.name ?? code}</b>
                              <span className="small muted num whitespace-nowrap">{c?.credits ?? 0} TC</span>
                            </span>
                            <span className="small muted">
                              <span className="code">{code}</span>
                              {covered.length > 0 && `, dạy ${covered.map(formatSkill).join(', ')}`}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      onClick={() => onSendToPlanner(result.exact.selected_courses)}
                      className="btn btn-main h-10"
                    >
                      Đưa {result.exact.selected_courses.length} môn vào Lập lộ trình
                      <ArrowRight size={16} />
                    </button>
                  </>
                )}

                {result.exact.uncoverable_skills.length > 0 && (
                  <Note kind="warn">
                    Không môn nào còn lại dạy {result.exact.uncoverable_skills.map(formatSkill).join(', ')}.
                  </Note>
                )}
                {result.missing_prerequisites.length > 0 && (
                  <Note>
                    <b>Cần học trước:</b>{' '}
                    {result.missing_prerequisites
                      .map((code) => {
                        const c = courseMap.get(code);
                        return c ? `${c.name} (${code})` : code;
                      })
                      .join(', ')}
                  </Note>
                )}

                <div>
                  <button type="button" aria-expanded={showCompare} onClick={() => setShowCompare((v) => !v)} className="link">
                    So sánh với thuật toán tham lam
                  </button>
                  {showCompare && (
                    <div className="mt-2">
                      <table className="table num">
                        <thead>
                          <tr>
                            <th scope="col">Thuật toán</th>
                            <th scope="col">Môn chọn</th>
                            <th scope="col">TC</th>
                            <th scope="col">ms</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>Tham lam (Chvátal)</td>
                            <td className="code">{result.greedy.selected_courses.join(', ') || '—'}</td>
                            <td>{result.greedy.total_credits}</td>
                            <td>{result.greedy.runtime_ms.toFixed(1)}</td>
                          </tr>
                          <tr>
                            <td className="font-semibold">Quy hoạch nguyên</td>
                            <td className="code">{result.exact.selected_courses.join(', ') || '—'}</td>
                            <td className="font-semibold">{result.exact.total_credits}</td>
                            <td>{result.exact.runtime_ms.toFixed(1)}</td>
                          </tr>
                        </tbody>
                      </table>
                      <p className="small muted num mt-1">
                        Tham lam / tối ưu = {ratio}.{' '}
                        {result.exact.lp_bound != null && `LP = ${result.exact.lp_bound.toFixed(2)}, `}
                        LB = {result.exact.lb}, Gap ={' '}
                        {result.exact.gap != null ? `${(result.exact.gap * 100).toFixed(1)}%` : '0%'}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        </aside>

        <section className="split-main" aria-label="Sơ đồ môn và kỹ năng">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 border-b border-[var(--rule)]">
            <h2 className="title">Môn nào dạy kỹ năng nào</h2>
            <div className="legend">
              <span><i className="key key-done" /> Nên học</span>
              <span><i className="key" /> Môn khác cũng dạy</span>
              <span><i className="key key-pre" /> Kỹ năng</span>
            </div>
          </div>

          {result && result.bipartite_edges.length > 0 ? (
            <>
              <div className="relative flex-1 min-h-0 overflow-hidden">
                <div ref={graphRef} className="sheet h-full w-full" />
                <GraphTools cyRef={cyRef} />
              </div>
              <p className="shrink-0 px-4 py-3 border-t border-[var(--rule)] small muted">
                {hoveredNode === null ? (
                  'Rê chuột vào một môn hoặc một kỹ năng để chỉ thấy các liên kết của nó.'
                ) : hoveredNode.kind === 'course' ? (
                  <>
                    <b className="text-[var(--ink)]">{courseMap.get(hoveredNode.id)?.name}</b>{' '}
                    <span className="code">{hoveredNode.id}</span>, {courseMap.get(hoveredNode.id)?.credits ?? 0} tín chỉ
                  </>
                ) : (
                  <>Kỹ năng <b className="text-[var(--ink)]">{formatSkill(hoveredNode.id)}</b></>
                )}
              </p>
            </>
          ) : (
            <div className="sheet flex-1 p-8">
              <p className="inline-block prose bg-[var(--paper)] py-1 pr-2">
                Chọn một hướng ở bên trái. CurriPath sẽ tìm tập môn ít tín chỉ nhất dạy đủ các kỹ năng của hướng đó và vẽ
                ở đây.
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
