import { useCallback, useEffect, useRef, useState } from 'react';
import { Note } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type CurriculumSummary,
  type HasseResponse,
  type SavedPlan,
  type ScheduleResponse,
  type TokenResponse,
  type UserInfo,
} from './client';
import { AuthModal } from './AuthModal';
import { CareerTab } from './CareerTab';
import { CurriculumTab } from './CurriculumTab';
import { Header, type ActiveTab } from './CurriPathHeader';
import { ImpactTab } from './ImpactTab';
import { PlannerTab, type PlannerConfig } from './PlannerTab';
import { onEngineStatus, type EngineStatus } from './engine/localFetch';
import { SNAPSHOT } from './engine/snapshot';
import {
  emptyDraft,
  fitDraft,
  readWorkspace,
  scheduleKey,
  withPassed,
  writeWorkspace,
  type CurriculumDraft,
  type StoredView,
  type StoredWorkspace,
} from './workspaceStorage';
import { RUN_PLACE } from './runtime';

// Phiên của máy chủ và của bản chạy trong trình duyệt không dùng chung được.
const tokenKey = () => (apiClient.runsInBrowser ? 'curripath_jwt_local' : 'curripath_jwt');
const storedToken = {
  get: () => { try { return localStorage.getItem(tokenKey()); } catch { return null; } },
  set: (token: string | null) => {
    try {
      if (token) localStorage.setItem(tokenKey(), token);
      else localStorage.removeItem(tokenKey());
    } catch { /* Không lưu được thì phiên chỉ kéo dài tới khi đóng trang. */ }
  },
};
const isTab = (tab: string): tab is ActiveTab => ['curriculum', 'planner', 'career', 'impact'].includes(tab);

/** CTĐT hiện được ngay mà không cần Python: đang mở dở lần trước, hoặc đầu danh mục. */
function openingView({ activeId, view, drafts }: StoredWorkspace): (StoredView & { draft: CurriculumDraft }) | null {
  const id = activeId ?? SNAPSHOT.summaries[0].id;
  const builtin = SNAPSHOT.curricula[id];
  const found = builtin ? { ...builtin, cycle: null, summary: null } : view?.detail?.id === id ? view : null;
  if (!found) return null;
  const draft = fitDraft(drafts[id], found.detail);
  return { ...found, hasse: found.hasse && withPassed(found.hasse, found.detail.courses, draft.passed), draft };
}

interface CurriPathWorkspaceProps {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  onClose?: () => void;
}

export default function CurriPathWorkspace({ theme, toggleTheme, onClose }: CurriPathWorkspaceProps) {
  const stored = useRef(readWorkspace());
  const [activeTab, setActiveTab] = useState<ActiveTab>(isTab(stored.current.tab) ? stored.current.tab : 'curriculum');
  const [backendOnline, setBackendOnline] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus>({ phase: 'idle' });
  const [inBrowser, setInBrowser] = useState(apiClient.runsInBrowser);
  const [apiUrlInput, setApiUrlInput] = useState(() => apiClient.getBaseUrl());
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [opening] = useState(() => (apiClient.runsInBrowser ? openingView(stored.current) : null));
  /** Đang hiện CTĐT mở sẵn: khi Python sẵn sàng thì không nạp đè lên việc người dùng đã làm. */
  const openedEarly = useRef(!!opening);
  const [curricula, setCurricula] = useState<CurriculumSummary[]>(() =>
    opening ? [...SNAPSHOT.summaries, ...(opening.summary ? [opening.summary] : [])] : []);
  const [activeCurriculum, setActiveCurriculum] = useState<CurriculumDetail | null>(opening?.detail ?? null);
  const [hasse, setHasse] = useState<HasseResponse | null>(opening?.hasse ?? null);
  const [cycle, setCycle] = useState<string[] | null>(opening?.cycle ?? null);
  const [passed, setPassed] = useState<string[]>(opening?.draft.passed ?? []);
  const [forcedCourses, setForcedCourses] = useState<string[]>(opening?.draft.forced ?? []);
  const [schedule, setSchedule] = useState<ScheduleResponse | null>(opening?.draft.schedule ?? null);
  const [scheduledWith, setScheduledWith] = useState<PlannerConfig | null>(opening?.draft.scheduledWith ?? null);
  const [scheduledFor, setScheduledFor] = useState(opening?.draft.scheduledFor ?? '');
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [plannerConfig, setPlannerConfig] = useState<PlannerConfig>(stored.current.config);

  useEffect(() => onEngineStatus(setEngineStatus), []);

  // Giữ bảng điểm, ràng buộc và lộ trình theo từng CTĐT qua các lần mở trang.
  useEffect(() => {
    if (!activeCurriculum) return;
    const { drafts, custom } = stored.current;
    stored.current = {
      version: 1,
      tab: activeTab,
      config: plannerConfig,
      activeId: activeCurriculum.id,
      custom: activeCurriculum.id === 'custom'
        ? { csv: activeCurriculum.csv_content ?? '', name: activeCurriculum.name, institution: activeCurriculum.institution }
        : custom,
      view: SNAPSHOT.curricula[activeCurriculum.id]
        ? null
        : { detail: activeCurriculum, hasse, cycle, summary: curricula.find(c => c.id === activeCurriculum.id) ?? null },
      drafts: { ...drafts, [activeCurriculum.id]: { passed, forced: forcedCourses, schedule, scheduledWith, scheduledFor } },
    };
    writeWorkspace(stored.current);
  }, [activeTab, plannerConfig, activeCurriculum, curricula, hasse, cycle, passed, forcedCourses, schedule, scheduledWith, scheduledFor]);

  const loadSeq = useRef(0);
  const showCurriculum = useCallback(
    (detail: CurriculumDetail, h: HasseResponse | null, cyc: string[] | null, draft: CurriculumDraft) => {
      loadSeq.current += 1;
      setActiveCurriculum(detail);
      setHasse(h);
      setCycle(cyc);
      setPassed(draft.passed);
      setForcedCourses(draft.forced);
      setSchedule(draft.schedule);
      setScheduledWith(draft.scheduledWith);
      setScheduledFor(draft.scheduledFor);
    },
    [],
  );

  const openCustom = useCallback(
    async (csv: string, name: string, institution: string, draft?: CurriculumDraft) => {
      const res = await apiClient.validateUpload(new File([csv], 'ctdt.csv', { type: 'text/csv' }), name, institution);
      if (!res.curriculum) throw new Error(res.message);
      showCurriculum(res.curriculum, res.hasse, res.cycle, fitDraft(draft, res.curriculum));
      return res.curriculum;
    },
    [showCurriculum],
  );

  const refreshPlans = useCallback(async () => {
    if (!apiClient.getToken()) {
      setSavedPlans([]);
      return;
    }
    try {
      const list = await apiClient.listPlans();
      setSavedPlans(list);
    } catch {
      setSavedPlans([]);
    }
  }, []);

  const loadCurriculumById = useCallback(async (id: string) => {
    const ready = apiClient.runsInBrowser ? SNAPSHOT.curricula[id] : undefined;
    if (ready) {
      const draft = fitDraft(stored.current.drafts[id], ready.detail);
      showCurriculum(ready.detail, withPassed(ready.hasse, ready.detail.courses, draft.passed), null, draft);
      return;
    }
    const seq = ++loadSeq.current;
    const detail = await apiClient.getCurriculum(id);
    const draft = fitDraft(stored.current.drafts[id], detail);
    const h = await apiClient.hasse(id, { passed: draft.passed });
    if (seq === loadSeq.current) showCurriculum(detail, h, null, draft);
  }, [showCurriculum]);

  const selectCurriculum = useCallback(async (id: string) => {
    setNotice(null);
    try {
      await loadCurriculumById(id);
    } catch (err) {
      setNotice(`Không mở được chương trình đào tạo: ${formatApiError(err)}`);
    }
  }, [loadCurriculumById]);

  const loadCatalog = useCallback(
    async (selectId?: string) => {
      const list = await apiClient.listCurricula();
      setCurricula(list);
      const { activeId, custom, drafts } = stored.current;
      if (!selectId && openedEarly.current && (activeId === 'custom' || list.some((c) => c.id === activeId))) return;
      if (!selectId && activeId === 'custom' && custom) {
        try {
          await openCustom(custom.csv, custom.name, custom.institution, drafts.custom);
          return;
        } catch { /* Tệp cũ không đọc được nữa thì mở CTĐT đầu danh mục. */ }
      }
      const wanted = selectId ?? activeId;
      const target = list.some((c) => c.id === wanted) ? wanted : list[0]?.id;
      if (target) await loadCurriculumById(target);
    },
    [loadCurriculumById, openCustom],
  );

  const restoreSession = useCallback(async () => {
    const token = storedToken.get();
    apiClient.setToken(token);
    if (!token) return;
    // Trong lúc chờ, người dùng có thể đã đăng nhập hoặc đăng xuất: khi đó câu trả lời này đã cũ.
    const replaced = () => apiClient.getToken() !== token;
    try {
      const me = await apiClient.me();
      if (replaced()) return;
      setUser(me);
      await refreshPlans();
    } catch {
      if (replaced()) return;
      storedToken.set(null);
      apiClient.setToken(null);
    }
  }, [refreshPlans]);

  const connect = useCallback(async () => {
    setLoadError(null);
    setBackendOnline(true);
    setUser(null);
    setSavedPlans([]);
    try {
      try {
        await loadCatalog();
      } catch (err) {
        if (apiClient.runsInBrowser) throw err;
        // Máy chủ ngủ, sập hoặc sai địa chỉ: chạy ngay trong trình duyệt để vẫn dùng được.
        apiClient.useBrowserEngine();
        const early = openingView(stored.current);
        if (early) {
          openedEarly.current = true;
          setInBrowser(true);
          setCurricula([...SNAPSHOT.summaries, ...(early.summary ? [early.summary] : [])]);
          showCurriculum(early.detail, early.hasse, early.cycle, early.draft);
        }
        setNotice(`Không kết nối được máy chủ CurriPath nên đang chạy ngay trong ${RUN_PLACE}. Tài khoản trên máy chủ tạm thời chưa dùng được.`);
        await loadCatalog();
      }
      await restoreSession();
    } catch (err) {
      setBackendOnline(false);
      setLoadError(formatApiError(err));
    } finally {
      setInBrowser(apiClient.runsInBrowser);
    }
  }, [loadCatalog, restoreSession, showCurriculum]);

  useEffect(() => { void connect(); }, [connect]);

  // Lần khởi động trước hỏng mà nay đã chạy được (người dùng vừa bấm tính lại): nạp nốt danh mục và phiên.
  useEffect(() => {
    if (engineStatus.phase === 'ready' && inBrowser && !backendOnline) void connect();
  }, [engineStatus, inBrowser, backendOnline, connect]);

  // Refresh Hasse diagram whenever `passed` changes for valid curricula
  useEffect(() => {
    if (!activeCurriculum || cycle) return;
    // Đánh dấu môn là thấy ngay; câu trả lời của API tới sau sẽ thay vào.
    setHasse((h) => h && withPassed(h, activeCurriculum.courses, passed));
    if (!backendOnline) return;
    let cancelled = false;
    apiClient
      .hasse(activeCurriculum.id, {
        passed,
        custom_csv: activeCurriculum.id === 'custom' ? activeCurriculum.csv_content : null,
        custom_name: activeCurriculum.name,
        custom_institution: activeCurriculum.institution,
      })
      .then((h) => {
        if (!cancelled) setHasse(h);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCurriculum, passed, cycle, backendOnline]);

  const handleTogglePassed = useCallback((code: string) => {
    setPassed((prev) =>
      prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code],
    );
  }, []);

  function handleAuthenticated(resp: TokenResponse) {
    apiClient.setToken(resp.access_token);
    storedToken.set(resp.access_token);
    setUser(resp.user);
    void refreshPlans();
  }

  function handleLogout() {
    apiClient.setToken(null);
    storedToken.set(null);
    setUser(null);
    setSavedPlans([]);
  }

  function handleSendToPlanner(courses: string[]) {
    setForcedCourses((prev) => Array.from(new Set([...prev, ...courses])));
    setActiveTab('planner');
  }

  function applySchedule(res: ScheduleResponse, config: PlannerConfig, forPassed = passed, forForced = forcedCourses) {
    setSchedule(res);
    setScheduledWith(config);
    setScheduledFor(scheduleKey(config, forPassed, forForced));
  }

  async function handleLoadSavedPlan(plan: SavedPlan) {
    setNotice(null);
    try {
      let detail = activeCurriculum;
      if (plan.custom_csv) {
        detail = await openCustom(plan.custom_csv, plan.custom_name, plan.custom_institution);
      } else if (!detail || detail.id !== plan.curriculum_id) {
        detail = await apiClient.getCurriculum(plan.curriculum_id);
        showCurriculum(detail, await apiClient.hasse(detail.id, { passed: plan.passed_courses }), null, emptyDraft());
      }
      setPassed(plan.passed_courses);
      setForcedCourses([]);
      const cmap = new Map(detail.courses.map((c) => [c.code, c]));
      const perTermCredits = plan.semesters.map((sem) =>
        sem.reduce((acc, code) => acc + (cmap.get(code)?.credits ?? 0), 0),
      );
      const officialTerms = detail.courses
        .map((c) => c.recommended_term)
        .filter((t): t is number => t != null);
      const officialMax = officialTerms.length > 0 ? Math.max(...officialTerms) : null;
      const config = { ...plannerConfig, startParity: plan.start_term_parity };
      setPlannerConfig(config);
      applySchedule(
        {
          status: 'feasible',
          semesters: plan.semesters,
          total_semesters: plan.semesters.length,
          lb: 0,
          ub: plan.semesters.length,
          gap: null,
          runtime_ms: 0,
          algorithm: plan.algorithm || 'saved_plan',
          stop_reason: `Khôi phục: ${plan.title}`,
          nodes_explored: 0,
          warning: null,
          official_comparison: {
            official_semesters: officialMax,
            optimized_semesters: plan.semesters.length,
            saved_semesters: officialMax != null ? officialMax - plan.semesters.length : null,
            per_term_credits: perTermCredits,
            total_scheduled_credits: perTermCredits.reduce((a, b) => a + b, 0),
          },
        },
        config,
        plan.passed_courses,
        [],
      );
    } catch (err) {
      setNotice(`Không mở được lộ trình "${plan.title}": ${formatApiError(err)}`);
    }
  }

  const scheduleIsStale = !!schedule && scheduledFor !== scheduleKey(plannerConfig, passed, forcedCourses);

  return (
    <div className="shell">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        curricula={curricula}
        activeCurriculum={activeCurriculum}
        onSelectCurriculum={(id) => void selectCurriculum(id)}
        theme={theme}
        toggleTheme={toggleTheme}
        inBrowser={inBrowser}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onBackToCodeLens={onClose}
        forcedCount={forcedCourses.length}
      />

      {notice && <Note bar onClose={() => setNotice(null)}>{notice}</Note>}

      {!backendOnline && (
        <Note
          bar
          kind="error"
          action={
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                apiClient.setBaseUrl(apiUrlInput);
                openedEarly.current &&= apiClient.runsInBrowser;
                void connect();
              }}
            >
              <input
                type="url"
                value={apiUrlInput}
                onChange={(e) => setApiUrlInput(e.target.value)}
                placeholder={`Để trống để chạy trong ${RUN_PLACE}`}
                aria-label="Địa chỉ máy chủ CurriPath"
                className="field w-72"
              />
              <button type="submit" className="btn btn-main">Thử lại</button>
            </form>
          }
        >
          <b>{activeCurriculum ? 'Chưa chạy được phần tính toán; bạn vẫn xem và đánh dấu môn được.' : 'Chưa mở được CurriPath.'}</b>{' '}
          {loadError} Hãy kiểm tra mạng rồi thử lại, hoặc nhập địa chỉ máy chủ riêng (nếu có).
        </Note>
      )}

      {activeTab === 'curriculum' && (
        <CurriculumTab
          curricula={curricula}
          activeCurriculum={activeCurriculum}
          hasse={hasse}
          passed={passed}
          theme={theme}
          user={user}
          onCustomValidated={(cur, h, cyc) => {
            showCurriculum(cur, h, cyc, emptyDraft());
          }}
          onCatalogChanged={(id) => void loadCatalog(id).catch((err) => setNotice(formatApiError(err)))}
          onTogglePassed={handleTogglePassed}
          onSetPassed={setPassed}
          onGoToPlanner={() => setActiveTab('planner')}
          cycle={cycle}
        />
      )}

      {activeTab === 'planner' && (
        <PlannerTab
          curriculum={activeCurriculum}
          passed={passed}
          forcedCourses={forcedCourses}
          config={plannerConfig}
          schedule={schedule}
          scheduledStartParity={scheduledWith?.startParity ?? 'odd'}
          stale={scheduleIsStale}
          hasCycle={!!cycle}
          user={user}
          savedPlans={savedPlans}
          onConfigChange={setPlannerConfig}
          onRemoveForced={(code) =>
            setForcedCourses((prev) => prev.filter((c) => c !== code))
          }
          onClearForced={() => setForcedCourses([])}
          onScheduleComputed={applySchedule}
          onLoadPlan={(plan) => void handleLoadSavedPlan(plan)}
          onPlansChanged={() => void refreshPlans()}
          onOpenAuth={() => setAuthOpen(true)}
        />
      )}

      {/* Hai thẻ này giữ nguyên lựa chọn và kết quả khi chuyển qua lại. */}
      <div className={activeTab === 'career' ? 'contents' : 'hidden'}>
        <CareerTab
          key={activeCurriculum?.id}
          active={activeTab === 'career'}
          curriculum={activeCurriculum}
          passed={passed}
          theme={theme}
          onSendToPlanner={handleSendToPlanner}
        />
      </div>

      <div className={activeTab === 'impact' ? 'contents' : 'hidden'}>
        <ImpactTab
          key={`${activeCurriculum?.id}:${JSON.stringify(schedule?.semesters)}`}
          curriculum={activeCurriculum}
          baseline={schedule}
          stale={scheduleIsStale}
          passed={passed}
          forcedCourses={forcedCourses}
          config={scheduledWith ?? plannerConfig}
          onGoToPlanner={() => setActiveTab('planner')}
          onUseSchedule={(res) => {
            const config = scheduledWith ?? plannerConfig;
            setPlannerConfig(config);
            applySchedule(res, config);
            setActiveTab('planner');
          }}
        />
      </div>

      {engineStatus.phase === 'starting' && (
        <div role="status" className="shrink-0 bg-[var(--paper)]">
          <div className="loading-line" aria-hidden="true" />
          <p className="px-5 py-1.5 small muted">
            {engineStatus.text}{' '}
            {activeCurriculum && 'Bạn cứ dùng tiếp; lệnh tính bấm lúc này sẽ tự chạy khi xong.'}
          </p>
        </div>
      )}

      <AuthModal
        open={authOpen}
        inBrowser={inBrowser}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
