import { localFetch } from './engine/localFetch.ts';

export type Parity = 'any' | 'odd' | 'even';
export type TermParity = 'odd' | 'even';
export type SolveStatus = 'optimal' | 'feasible' | 'infeasible' | 'timeout';
export type ScheduleAlgorithm =
  | 'branch_and_bound'
  | 'list_heuristic'
  | 'unbounded_dp'
  | 'coffman_graham'
  | 'hu';

export interface UserInfo {
  id: number;
  username: string;
  role: 'student' | 'staff';
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  user: UserInfo;
}

export interface CourseItem {
  code: string;
  name: string;
  credits: number;
  prereqs: string[];
  coreqs: string[];
  parity: Parity;
  elective_group: string | null;
  skills: string[];
  recommended_term: number | null;
}

export interface ElectiveGroupItem {
  group_id: string;
  required_count: number;
  /** Khác null thì nhóm tính theo số tín chỉ, và `required_count` bằng 0. */
  required_credits: number | null;
  name: string;
}

export interface CurriculumSummary {
  id: string;
  name: string;
  institution: string;
  course_count: number;
  total_credits: number;
  elective_group_count: number;
  is_builtin: boolean;
}

export interface CurriculumDetail {
  id: string;
  name: string;
  institution: string;
  courses: CourseItem[];
  elective_groups: ElectiveGroupItem[];
  all_skills: string[];
  csv_content?: string | null;
}

export interface HasseResponse {
  hasse_edges: Array<[string, string]>;
  layers: Record<string, number>;
  status: Record<string, 'completed' | 'eligible' | 'locked'>;
  topo_order: string[];
}

export interface ValidateCurriculumResponse {
  valid: boolean;
  message: string;
  cycle: string[] | null;
  curriculum: CurriculumDetail | null;
  hasse: HasseResponse | null;
}

export interface OfficialComparison {
  official_semesters: number | null;
  optimized_semesters: number;
  saved_semesters: number | null;
  per_term_credits: number[];
  total_scheduled_credits: number;
}

export interface ScheduleRequestPayload {
  algorithm?: ScheduleAlgorithm;
  max_courses?: number | null;
  max_credits?: number | null;
  start_term_parity?: TermParity;
  use_parity?: boolean;
  use_coreqs?: boolean;
  forced_courses?: string[];
  passed?: string[];
  time_limit_s?: number;
  custom_csv?: string | null;
  custom_name?: string;
  custom_institution?: string;
}

export interface ScheduleResponse {
  status: SolveStatus;
  semesters: string[][];
  total_semesters: number;
  lb: number;
  ub: number | null;
  gap: number | null;
  runtime_ms: number;
  algorithm: string;
  stop_reason: string;
  nodes_explored: number;
  warning: string | null;
  official_comparison: OfficialComparison;
}

export interface ParetoRequestPayload extends Omit<ScheduleRequestPayload, 'algorithm'> {
  /** Xét thêm tối đa bao nhiêu kỳ so với lộ trình ngắn nhất. */
  extra_semesters?: number;
}

export interface ParetoPoint {
  schedule: ScheduleResponse;
  term_credits: number[];
  /** Độ lệch chuẩn của số tín chỉ mỗi kỳ. */
  std_dev: number;
  /** Kỳ nặng nhất trừ kỳ nhẹ nhất. */
  credit_range: number;
  std_lower_bound: number;
  /** Đạt cận dưới: không lộ trình nào cùng số kỳ (và cùng các môn) đều hơn. */
  balance_proven: boolean;
  on_front: boolean;
}

export interface ParetoResponse {
  status: SolveStatus;
  points: ParetoPoint[];
  stop_reason: string;
  runtime_ms: number;
}

export interface SkillCoverOut {
  status: SolveStatus;
  selected_courses: string[];
  total_credits: number;
  covered_skills: string[];
  uncoverable_skills: string[];
  lb: number;
  ub: number | null;
  gap: number | null;
  runtime_ms: number;
  algorithm: string;
  lp_bound: number | null;
}

export interface BipartiteEdge {
  course: string;
  skill: string;
  selected: boolean;
}

export interface ElectivesResponse {
  greedy: SkillCoverOut;
  exact: SkillCoverOut;
  missing_prerequisites: string[];
  bipartite_edges: BipartiteEdge[];
  all_skills: string[];
}

export interface AffectedCourse {
  code: string;
  old_term: number;
  new_term: number;
}

export interface ImpactResponse {
  failed_courses: string[];
  fail_term: number;
  baseline_semesters: number;
  new_semesters: number;
  delay_semesters: number;
  affected_courses: AffectedCourse[];
  new_schedule: ScheduleResponse;
  warning: string | null;
}

export interface FailureRiskItem {
  code: string;
  delay_semesters: number;
  shifted_count: number;
  earliest_term: number;
  impact: ImpactResponse;
}

export interface FailureRiskRankingResponse {
  total_courses: number;
  delayed_courses: number;
  max_delay: number;
  items: FailureRiskItem[];
}

export interface UncertaintyRequestPayload {
  /** Các môn phải qua; bỏ trống thì máy chủ tự chọn. */
  courses?: string[] | null;
  fail_probs: Record<string, number>;
  default_fail_prob?: number;
  runs?: number;
  seed?: number;
  max_courses?: number | null;
  max_credits?: number | null;
  start_term_parity?: TermParity;
  use_parity?: boolean;
  use_coreqs?: boolean;
  passed?: string[];
  custom_csv?: string | null;
  custom_name?: string;
  custom_institution?: string;
}

export interface UncertaintyResponse {
  expected_semesters: number;
  /** Khoảng tin cậy 95% của kỳ vọng, không phải của một sinh viên. */
  ci_low: number;
  ci_high: number;
  std_dev: number;
  distribution: Array<{ semesters: number; probability: number }>;
  no_failure_semesters: number;
  /** E[H*] của MDP; null khi có quá nhiều môn để giải chính xác. */
  exact_expected_semesters: number | null;
  /** Tập môn đăng ký tối ưu ở kỳ tới theo chính sách MDP (null nếu dùng heuristic). */
  first_action?: string[] | null;
  /** Số trạng thái Bellman đã duyệt khi giải MDP chính xác. */
  states_explored?: number | null;
  /** Trung vị (P50) và phân vị 90% (P90) số học kỳ tốt nghiệp. */
  p50_semesters?: number | null;
  p90_semesters?: number | null;
  /** Xác suất tốt nghiệp đúng hạn (<= no_failure_semesters). */
  on_time_probability?: number | null;
  policy: 'mdp_exact' | 'list_heuristic';
  course_count: number;
  runs: number;
  seed: number;
  runtime_ms: number;
}

export interface PlanExtra {
  start_term_parity: TermParity;
  algorithm: string;
  /** Tệp CTĐT tự tải lên, để mở lại được lộ trình không thuộc danh mục. */
  custom_csv: string | null;
  custom_name: string;
  custom_institution: string;
}

export interface SavedPlan extends PlanExtra {
  id: number;
  title: string;
  curriculum_id: string;
  passed_courses: string[];
  semesters: string[][];
  notes: string;
  created_at: string;
}

export interface ValidationIssueItem {
  row: number | null;
  field: string;
  message: string;
}

export interface TranscriptResponse {
  passed: string[];
  failed: string[];
  pending: string[];
  unknown_codes: string[];
  issues: ValidationIssueItem[];
  /** Không có cột điểm nào được nhận ra: mọi môn trong tệp được coi là đã học xong. */
  has_grades: boolean;
}

export class ApiError extends Error {
  status: number;
  issues: ValidationIssueItem[];
  cycle: string[] | null;

  constructor(
    status: number,
    message: string,
    issues: ValidationIssueItem[] = [],
    cycle: string[] | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.issues = issues;
    this.cycle = cycle;
  }
}

export function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.issues.length > 0) {
      const details = err.issues
        .slice(0, 5)
        .map((i) => (i.row != null ? `dòng ${i.row} (${i.field}): ${i.message}` : `(${i.field}): ${i.message}`))
        .join('; ');
      return `${err.message} — ${details}`;
    }
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'Đã xảy ra lỗi không xác định khi kết nối máy chủ.';
}

const API_URL_STORAGE_KEY = 'curripath_api_url';

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  // Preserve explicit proxy path prefixes like /curripath-api
  if (trimmed.startsWith('/')) {
    return trimmed.replace(/\/v1$/i, '');
  }
  return trimmed.replace(/\/api(?:\/v1)?$/i, '');
}

function resolveInitialBaseUrl(): string {
  if (typeof window !== 'undefined') {
    // Chỉ nhận địa chỉ từ đường dẫn khi chạy trên máy: nếu không, một liên kết lạ có thể
    // khiến mật khẩu và phiên đăng nhập bị gửi tới máy chủ khác.
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    const param = isLocal ? new URLSearchParams(window.location.search).get('curripath_api') : null;
    if (param && param.trim()) {
      const cleaned = normalizeBaseUrl(param);
      try {
        window.localStorage.setItem(API_URL_STORAGE_KEY, cleaned);
      } catch {
        // Ignore storage restrictions
      }
      return cleaned;
    }
    try {
      const stored = window.localStorage.getItem(API_URL_STORAGE_KEY);
      if (stored && stored.trim()) return normalizeBaseUrl(stored);
    } catch {
      // Ignore storage restrictions
    }
  }
  const env =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string> }).env
      : undefined;
  const envUrl = env?.VITE_CURRIPATH_API_URL || '';
  if (envUrl.trim()) return normalizeBaseUrl(envUrl);
  // Default to the /curripath-api reverse proxy when served locally (Vite dev or Kiri/Docker Nginx)
  if (
    typeof window !== 'undefined' &&
    (['localhost', '127.0.0.1'].includes(window.location.hostname) ||
      window.location.hostname.endsWith('.kiri.local'))
  ) {
    return '/curripath-api';
  }
  return '';
}

export class CurriPathApi {
  private baseUrl: string;
  private fetchImpl: typeof fetch;
  private localImpl: typeof fetch;
  private token: string | null = null;

  constructor(
    baseUrl: string = resolveInitialBaseUrl(),
    fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    localImpl: typeof fetch = localFetch,
  ) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.fetchImpl = fetchImpl;
    this.localImpl = localImpl;
  }

  /** Không có địa chỉ máy chủ thì chạy ngay trong trình duyệt. */
  get runsInBrowser(): boolean {
    return !this.baseUrl;
  }

  /** Dùng bộ máy trong trình duyệt cho lần mở trang này (không quên địa chỉ máy chủ đã lưu). */
  useBrowserEngine(): void {
    this.baseUrl = '';
  }

  private send(path: string, init: RequestInit): Promise<Response> {
    return this.runsInBrowser ? this.localImpl(path, init) : this.fetchImpl(this.buildUrl(path), init);
  }

  setBaseUrl(url: string): void {
    this.baseUrl = normalizeBaseUrl(url);
    if (typeof window !== 'undefined') {
      try {
        if (this.baseUrl) {
          window.localStorage.setItem(API_URL_STORAGE_KEY, this.baseUrl);
        } else {
          window.localStorage.removeItem(API_URL_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
    }
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private buildHeaders(extra?: Record<string, string>): Headers {
    const headers = new Headers(extra);
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    return headers;
  }

  private buildUrl(path: string): string {
    if (this.baseUrl.startsWith('/')) {
      return `${this.baseUrl}${path.replace(/^\/api/, '')}`;
    }
    return `${this.baseUrl}${path}`;
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = this.buildHeaders(init.headers as Record<string, string> | undefined);
    const res = await this.send(path, { ...init, headers });
    if (!res.ok) {
      let message = `Lỗi máy chủ (HTTP ${res.status})`;
      let issues: ValidationIssueItem[] = [];
      let cycle: string[] | null = null;
      try {
        const data = (await res.json()) as { detail?: unknown };
        if (typeof data.detail === 'string') {
          message = data.detail;
        } else if (data.detail && typeof data.detail === 'object') {
          const obj = data.detail as {
            message?: string;
            issues?: ValidationIssueItem[];
            cycle?: string[];
          };
          if (obj.message) message = obj.message;
          if (Array.isArray(obj.issues)) issues = obj.issues;
          if (Array.isArray(obj.cycle)) cycle = obj.cycle;
        }
      } catch {
        // Ignore non-JSON body
      }
      throw new ApiError(res.status, message, issues, cycle);
    }
    return (await res.json()) as T;
  }

  async health(): Promise<{ status: string }> {
    return this.requestJson('/api/v1/health');
  }

  async login(username: string, password: string): Promise<TokenResponse> {
    return this.requestJson('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  }

  async register(username: string, password: string): Promise<TokenResponse> {
    return this.requestJson('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  }

  async me(): Promise<UserInfo> {
    return this.requestJson('/api/v1/auth/me');
  }

  async listCurricula(): Promise<CurriculumSummary[]> {
    return this.requestJson('/api/v1/curricula');
  }

  async getCurriculum(id: string): Promise<CurriculumDetail> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(id)}`);
  }

  async validateUpload(file: File, name: string, institution: string): Promise<ValidateCurriculumResponse> {
    const form = new FormData();
    form.append('file', file);
    form.append('name', name);
    form.append('institution', institution);
    return this.requestJson('/api/v1/curricula/validate', { method: 'POST', body: form });
  }

  async importTranscript(curriculumId: string, file: File, customCsv?: string | null): Promise<TranscriptResponse> {
    const form = new FormData();
    form.append('file', file);
    if (customCsv != null) form.append('custom_csv', new File([customCsv], 'ctdt.csv', { type: 'text/csv' }));
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/transcript`, { method: 'POST', body: form });
  }

  async createCurriculum(file: File, name: string, institution: string): Promise<CurriculumSummary> {
    const form = new FormData();
    form.append('file', file);
    form.append('name', name);
    form.append('institution', institution);
    return this.requestJson('/api/v1/curricula', { method: 'POST', body: form });
  }

  async deleteCurriculum(id: string): Promise<{ deleted: string }> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async hasse(
    curriculumId: string,
    payload: { passed: string[]; custom_csv?: string | null; custom_name?: string; custom_institution?: string },
  ): Promise<HasseResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/hasse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async schedule(curriculumId: string, payload: ScheduleRequestPayload): Promise<ScheduleResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async pareto(curriculumId: string, payload: ParetoRequestPayload): Promise<ParetoResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/pareto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async electives(
    curriculumId: string,
    payload: {
      target_skills: string[];
      passed: string[];
      electives_only: boolean;
      custom_csv?: string | null;
      custom_name?: string;
      custom_institution?: string;
    },
  ): Promise<ElectivesResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/electives`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async impact(
    curriculumId: string,
    payload: {
      baseline_semesters: string[][];
      failed_courses: string[];
      max_courses: number | null;
      max_credits: number | null;
      start_term_parity: TermParity;
      use_parity: boolean;
      use_coreqs: boolean;
      forced_courses: string[];
      passed: string[];
      allow_elective_substitution: boolean;
      algorithm: 'branch_and_bound' | 'list_heuristic';
      custom_csv?: string | null;
      custom_name?: string;
      custom_institution?: string;
    },
  ): Promise<ImpactResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/impact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }


  async rankFailureRisks(
    curriculumId: string,
    payload: Omit<ScheduleRequestPayload, 'algorithm'> & { baseline_semesters: string[][] },
  ): Promise<FailureRiskRankingResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/impact/rank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async uncertainty(curriculumId: string, payload: UncertaintyRequestPayload): Promise<UncertaintyResponse> {
    return this.requestJson(`/api/v1/curricula/${encodeURIComponent(curriculumId)}/uncertainty`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async listPlans(): Promise<SavedPlan[]> {
    return this.requestJson('/api/v1/plans');
  }

  async savePlan(payload: {
    title: string;
    curriculum_id: string;
    passed_courses: string[];
    semesters: string[][];
    notes?: string;
  } & Partial<PlanExtra>): Promise<SavedPlan> {
    return this.requestJson('/api/v1/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async deletePlan(planId: number): Promise<{ deleted: number }> {
    return this.requestJson(`/api/v1/plans/${planId}`, { method: 'DELETE' });
  }

  async exportPdf(payload: {
    title: string;
    curriculum_id: string;
    semesters: string[][];
    passed?: string[];
    algorithm?: string;
    student_name?: string;
    custom_csv?: string | null;
    custom_name?: string;
    custom_institution?: string;
  }): Promise<Blob> {
    const headers = this.buildHeaders({ 'Content-Type': 'application/json' });
    const res = await this.send('/api/v1/export/pdf', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new ApiError(res.status, `Không thể xuất PDF (HTTP ${res.status})`);
    }
    return await res.blob();
  }
}

export const apiClient = new CurriPathApi();
