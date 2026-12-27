import type { CourseItem, CurriculumDetail, CurriculumSummary, ElectiveGroupItem, HasseResponse, ScheduleResponse } from './client.ts';
import type { PlannerConfig } from './PlannerTab.tsx';

export const WORKSPACE_KEY = 'curripath.workspace.v1';
export const DEFAULT_CONFIG: PlannerConfig = {
  algorithm: 'list_heuristic', maxCourses: 7, maxCredits: 22, startParity: 'odd', useParity: true, useCoreqs: true,
};

/** Công việc dở dang của một CTĐT: mỗi chương trình có bảng điểm và lộ trình riêng. */
export interface CurriculumDraft {
  passed: string[];
  forced: string[];
  schedule: ScheduleResponse | null;
  /** Thiết lập đã dùng để xếp `schedule` (khác với thiết lập đang chỉnh trên thanh công cụ). */
  scheduledWith: PlannerConfig | null;
  scheduledFor: string;
}

/** CTĐT ngoài danh mục tích hợp sẵn đang mở, giữ nguyên câu trả lời của API để lần sau hiện lại ngay. */
export interface StoredView {
  detail: CurriculumDetail;
  hasse: HasseResponse | null;
  cycle: string[] | null;
  /** Dòng trong danh mục; null nếu là tệp của người dùng. */
  summary: CurriculumSummary | null;
}

export interface StoredWorkspace {
  version: 1;
  tab: string;
  config: PlannerConfig;
  activeId: string | null;
  custom: { csv: string; name: string; institution: string } | null;
  drafts: Record<string, CurriculumDraft>;
  view?: StoredView | null;
}

export const emptyDraft = (): CurriculumDraft => ({ passed: [], forced: [], schedule: null, scheduledWith: null, scheduledFor: '' });
export const emptyWorkspace = (): StoredWorkspace => ({
  version: 1, tab: 'curriculum', config: DEFAULT_CONFIG, activeId: null, custom: null, drafts: {},
});

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const browserStorage = (): Store | null => {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};

export function readWorkspace(storage: Store | null = browserStorage()): StoredWorkspace {
  try {
    const saved = JSON.parse(storage?.getItem(WORKSPACE_KEY) ?? 'null') as Partial<StoredWorkspace> | null;
    if (!saved || saved.version !== 1 || typeof saved.drafts !== 'object' || !saved.drafts) return emptyWorkspace();
    return { ...emptyWorkspace(), ...saved, config: { ...DEFAULT_CONFIG, ...saved.config } };
  } catch {
    return emptyWorkspace();
  }
}

export function writeWorkspace(workspace: StoredWorkspace, storage: Store | null = browserStorage()): void {
  try {
    storage?.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
  } catch {
    // Hết chỗ: bỏ `view` (chỉ để mở nhanh) để vẫn giữ được bảng điểm và lộ trình.
    try { storage?.setItem(WORKSPACE_KEY, JSON.stringify({ ...workspace, view: null })); } catch { /* Vẫn dùng tiếp trong phiên này. */ }
  }
}

const isCodes = (value: unknown): value is string[] => Array.isArray(value) && value.every(x => typeof x === 'string');

/** Bỏ những gì không còn khớp với CTĐT (dữ liệu chương trình có thể đã được cập nhật). */
export function fitDraft(draft: CurriculumDraft | undefined, curriculum: CurriculumDetail): CurriculumDraft {
  if (!draft || !isCodes(draft.passed) || !isCodes(draft.forced)) return emptyDraft();
  const known = new Set(curriculum.courses.map(c => c.code));
  const scheduleFits = !!draft.schedule && !!draft.scheduledWith && Array.isArray(draft.schedule.semesters) &&
    draft.schedule.semesters.every(s => isCodes(s) && s.every(c => known.has(c)));
  return {
    passed: draft.passed.filter(c => known.has(c)),
    forced: draft.forced.filter(c => known.has(c)),
    schedule: scheduleFits ? draft.schedule : null,
    scheduledWith: scheduleFits ? draft.scheduledWith : null,
    scheduledFor: scheduleFits ? draft.scheduledFor : '',
  };
}

/** Trạng thái từng môn theo bảng điểm mới, cùng quy tắc với `compute_hasse_layers`; cạnh và tầng không đổi. */
export function withPassed(hasse: HasseResponse, courses: CourseItem[], passed: string[]): HasseResponse {
  const done = new Set(passed);
  const status: HasseResponse['status'] = {};
  for (const c of courses) {
    status[c.code] = done.has(c.code) ? 'completed' : c.prereqs.every(p => done.has(p)) ? 'eligible' : 'locked';
  }
  return { ...hasse, status };
}

/** Đổi bảng điểm hay ràng buộc thì lộ trình đang hiện không còn khớp nữa. */
export const scheduleKey = (config: PlannerConfig, passed: string[], forced: string[]) =>
  JSON.stringify([config, [...passed].sort(), [...forced].sort()]);

/** Số kỳ của kế hoạch chuẩn, hoặc 0 khi chương trình không công bố kế hoạch từng kỳ (chỉ vài môn có ghi kỳ). */
export function standardPlanTerms(courses: CourseItem[]): number {
  const mandatory = courses.filter(c => !c.elective_group);
  const dated = mandatory.filter(c => c.recommended_term != null);
  if (dated.length === 0 || dated.length * 2 < mandatory.length) return 0;
  return Math.max(...courses.map(c => c.recommended_term ?? 0));
}

/** Các môn đã học nếu đi đúng kế hoạch chuẩn tới hết kỳ `term`; nhóm tự chọn chỉ lấy đủ số môn (hoặc số tín chỉ) yêu cầu. */
export function coursesThroughTerm(courses: CourseItem[], groups: ElectiveGroupItem[], term: number): string[] {
  const byCredits = new Set(groups.filter(g => g.required_credits != null).map(g => g.group_id));
  const left = new Map(groups.map(g => [g.group_id, g.required_credits ?? g.required_count]));
  return courses
    .filter(c => c.recommended_term != null && c.recommended_term <= term)
    .sort((a, b) => a.recommended_term! - b.recommended_term!)
    .filter(c => {
      if (!c.elective_group) return true;
      const remaining = left.get(c.elective_group) ?? 0;
      left.set(c.elective_group, remaining - (byCredits.has(c.elective_group) ? c.credits : 1));
      return remaining > 0;
    })
    .map(c => c.code);
}

/**
 * Số tín chỉ đã tích lũy trên số tín chỉ cần để tốt nghiệp. Môn tự chọn chỉ được tính tới định mức của nhóm;
 * nhóm tính theo số môn thì mỗi môn được tính như môn nhẹ nhất, giống `_credits_to_graduate` ở API.
 */
export function degreeProgress(courses: CourseItem[], groups: ElectiveGroupItem[], passed: ReadonlySet<string>): { earned: number; required: number } {
  const sum = (credits: number[]) => credits.reduce((a, b) => a + b, 0);
  const mandatory = courses.filter(c => !c.elective_group);
  let required = sum(mandatory.map(c => c.credits));
  let earned = sum(mandatory.filter(c => passed.has(c.code)).map(c => c.credits));
  for (const group of groups) {
    const options = courses.filter(c => c.elective_group === group.group_id);
    const done = options.filter(c => passed.has(c.code));
    if (group.required_credits != null) {
      required += group.required_credits;
      earned += Math.min(group.required_credits, sum(done.map(c => c.credits)));
    } else {
      const lightest = options.map(c => c.credits).sort((a, b) => a - b).slice(0, group.required_count);
      required += sum(lightest);
      earned += sum(lightest.slice(0, done.length));
    }
  }
  return { earned, required };
}

const csvCell = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** Bảng điểm trống của một CTĐT: điền điểm rồi nhập lại. Ô để trống là môn chưa có điểm. */
export const transcriptTemplate = (courses: CourseItem[]): string =>
  ['Mã học phần,Tên học phần,Điểm hệ 10,Điểm chữ', ...courses.map(c => `${csvCell(c.code)},${csvCell(c.name)},,`), ''].join('\n');

export const SAMPLE_CSV = `code,name,credits,prereqs,coreqs,parity,elective_group,elective_required,elective_credits,skills,recommended_term
TOAN1,Giải tích 1,4,,,odd,,,,math,1
LT1,Nhập môn lập trình,3,,,odd,,,,programming,1
TH1,Thực hành lập trình,1,,LT1,any,,,,programming,1
CTDL,Cấu trúc dữ liệu và giải thuật,4,LT1,,even,,,,algorithms,2
TRR,Toán rời rạc,3,TOAN1,,even,,,,math,2
HM,Học máy,3,CTDL;TRR,,odd,TUCHON,1,,ml;python,3
WEB,Phát triển web,3,CTDL,,odd,TUCHON,1,,web;cloud,3
`;
