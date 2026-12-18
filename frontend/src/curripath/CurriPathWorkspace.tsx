import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, Loader2, WifiOff, X } from 'lucide-react';
import './curripath.css';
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
import { onEngineStatus } from './engine/localFetch';
import {
  emptyDraft,
  fitDraft,
  readWorkspace,
  scheduleKey,
  writeWorkspace,
  type CurriculumDraft,
} from './workspaceStorage';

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
  const [engineStatus, setEngineStatus] = useState<string | null>(null);
  const [inBrowser, setInBrowser] = useState(apiClient.runsInBrowser);
  const [apiUrlInput, setApiUrlInput] = useState(() => apiClient.getBaseUrl());
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [curricula, setCurricula] = useState<CurriculumSummary[]>([]);
  const [activeCurriculum, setActiveCurriculum] = useState<CurriculumDetail | null>(null);
  const [hasse, setHasse] = useState<HasseResponse | null>(null);
  const [cycle, setCycle] = useState<string[] | null>(null);
  const [passed, setPassed] = useState<string[]>([]);
  const [forcedCourses, setForcedCourses] = useState<string[]>([]);
  const [schedule, setSchedule] = useState<ScheduleResponse | null>(null);
  const [scheduledWith, setScheduledWith] = useState<PlannerConfig | null>(null);
  const [scheduledFor, setScheduledFor] = useState('');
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
      drafts: { ...drafts, [activeCurriculum.id]: { passed, forced: forcedCourses, schedule, scheduledWith, scheduledFor } },
    };
    writeWorkspace(stored.current);
  }, [activeTab, plannerConfig, activeCurriculum, passed, forcedCourses, schedule, scheduledWith, scheduledFor]);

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
    try {
      setUser(await apiClient.me());
      await refreshPlans();
    } catch {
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
        setNotice('Không kết nối được máy chủ CurriPath nên đang chạy ngay trong trình duyệt. Tài khoản trên máy chủ tạm thời chưa dùng được.');
        await loadCatalog();
      }
      await restoreSession();
    } catch (err) {
      setBackendOnline(false);
      setLoadError(formatApiError(err));
    } finally {
      setInBrowser(apiClient.runsInBrowser);
    }
  }, [loadCatalog, restoreSession]);

  useEffect(() => { void connect(); }, [connect]);

  // Refresh Hasse diagram whenever `passed` changes for valid curricula
  useEffect(() => {
    if (!activeCurriculum || cycle || !backendOnline) return;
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
    <div className="app-shell cp-root">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={theme}
        toggleTheme={toggleTheme}
        backendOnline={backendOnline}
        inBrowser={inBrowser}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onBackToCodeLens={onClose}
        forcedCount={forcedCourses.length}
        hasSchedule={!!schedule && schedule.semesters.length > 0}
        scheduleStale={scheduleIsStale}
      />

      {engineStatus && (
        <div role="status" className="shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)]">
          <div className="cp-loading-line" aria-hidden="true" />
          <div className="px-4 py-2 text-xs flex items-center gap-2 text-[var(--text-secondary)]">
            <Loader2 size={13} className="animate-spin text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span>{engineStatus}</span>
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="cp-fade-in shrink-0 px-4 py-2 text-xs flex items-center gap-2.5 border-b border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"
        >
          <Info size={14} className="shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span className="flex-1 leading-snug">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="w-6 h-6 rounded-md grid place-items-center hover:bg-blue-500/15 transition-colors"
            aria-label="Đóng thông báo"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {!backendOnline && (
        <div
          role="alert"
          className="cp-fade-in notice-amber shrink-0 px-4 py-2.5 text-xs flex flex-wrap items-center gap-2.5 border-x-0 border-t-0"
        >
          <WifiOff size={15} className="shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[220px] leading-snug">
            <b>Chưa mở được CurriPath.</b> {loadError} Hãy kiểm tra mạng rồi thử lại, hoặc nhập địa chỉ máy chủ riêng (nếu có):
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="Để trống để chạy trong trình duyệt"
              aria-label="Địa chỉ máy chủ CurriPath"
              className="h-8 px-2.5 rounded-lg border border-amber-500/50 bg-[var(--bg-panel)] text-[var(--text-primary)] text-xs min-w-[230px]"
            />
            <button
              type="button"
              onClick={() => {
                apiClient.setBaseUrl(apiUrlInput);
                void connect();
              }}
              className="notice-action h-8 px-3.5 rounded-lg text-xs font-semibold"
            >
              Thử lại
            </button>
          </div>
        </div>
      )}

      {activeTab === 'curriculum' && (
        <CurriculumTab
          curricula={curricula}
          activeCurriculum={activeCurriculum}
          hasse={hasse}
          passed={passed}
          theme={theme}
          user={user}
          onSelectCurriculum={(id) => void selectCurriculum(id)}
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

      <AuthModal
        open={authOpen}
        inBrowser={inBrowser}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
