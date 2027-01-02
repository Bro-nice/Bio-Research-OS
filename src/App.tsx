import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  FileDown,
  FolderPlus,
  GitBranch,
  Globe,
  KeyRound,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Puzzle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  UserPlus,
  WifiOff,
  Workflow,
} from 'lucide-react';
import { CommandPalette, type WorkspaceView } from './components/CommandPalette';
import { CopilotDrawer } from './components/CopilotDrawer';
import { ManuscriptView } from './components/ManuscriptView';
import { OnboardingModal } from './components/OnboardingModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RealDataOnboardingModal } from './components/RealDataOnboardingModal';
import {
  AuthModal,
  InviteModal,
  NewProjectModal,
  ReportModal,
  UploadModal,
} from './components/ReportAndAuthModals';
import { RightInspector, type InspectorTarget } from './components/RightInspector';
import { useOnlineStatus } from './hooks/usePWA';

// Lazy-load secondary views so heavy charts, editors, and WASM workers stay off the initial critical path.
const ComplianceView = lazy(() =>
  import('./components/ComplianceView').then((m) => ({ default: m.ComplianceView }))
);
const DatasetsView = lazy(() =>
  import('./components/DatasetsView').then((m) => ({ default: m.DatasetsView }))
);
const IntegrationsView = lazy(() =>
  import('./components/IntegrationsView').then((m) => ({ default: m.IntegrationsView }))
);
const KnowledgeGraphView = lazy(() =>
  import('./components/KnowledgeGraphView').then((m) => ({ default: m.KnowledgeGraphView }))
);
const MarketplaceView = lazy(() =>
  import('./components/MarketplaceView').then((m) => ({ default: m.MarketplaceView }))
);
const NegativeLedgerView = lazy(() =>
  import('./components/NegativeLedgerView').then((m) => ({ default: m.NegativeLedgerView }))
);
const NotebookView = lazy(() =>
  import('./components/NotebookView').then((m) => ({ default: m.NotebookView }))
);
const PipelineView = lazy(() =>
  import('./components/PipelineView').then((m) => ({ default: m.PipelineView }))
);
const ShareSnapshotView = lazy(() =>
  import('./components/ShareSnapshotView').then((m) => ({ default: m.ShareSnapshotView }))
);
const VisualsView = lazy(() =>
  import('./components/VisualsView').then((m) => ({ default: m.VisualsView }))
);
import {
  clearGoogleDriveAccessToken,
  initGoogleAuth,
  signInWithGoogleDrive,
  signOutGoogle,
} from './lib/googleAuth';
import { LOCALE_OPTIONS, useI18n, type LocaleCode } from './lib/i18n';
import {
  cacheProjectsLocally,
  enqueueOfflineAction,
  listQueuedActions,
  loadCachedProjects,
  removeQueuedAction,
} from './lib/offlineStore';
import {
  BUILTIN_PLUGINS,
  loadCustomPlugins,
  loadEnabledPluginIds,
  saveCustomPlugins,
  saveEnabledPluginIds,
  type BioPlugin,
} from './lib/plugins';
import { canEnablePlugin } from './lib/phase8';
import { selectProjectStats } from './lib/selectors';
import type { StudyTemplate } from './lib/templates';
import type {
  ApiKeyScope,
  ApiKeySummary,
  AuthUser,
  BioConnectorResponse,
  BioConnectorSource,
  ClaimAssertion,
  CopilotMode,
  GraphQueryResult,
  NegativeResultEntry,
  ResearchProject,
  ShareSnapshot,
} from './lib/types';

type ThemeMode = 'vellum' | 'graphite';

const THEME_STORAGE_KEY = 'bioos-theme';

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'vellum' || saved === 'graphite') return saved;
  } catch {
    // localStorage unavailable
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'graphite';
  }
  return 'vellum';
}

const PRIMARY_NAV: Array<{
  id: WorkspaceView;
  labelKey: 'navManuscript' | 'navGraph' | 'navPipelines' | 'navNotebook' | 'navVisuals' | 'navDatasets';
  icon: typeof BookOpen;
  shortcut?: string;
}> = [
  { id: 'manuscript', labelKey: 'navManuscript', icon: BookOpen, shortcut: 'G M' },
  { id: 'graph', labelKey: 'navGraph', icon: GitBranch, shortcut: 'G E' },
  { id: 'pipelines', labelKey: 'navPipelines', icon: Workflow },
  { id: 'notebook', labelKey: 'navNotebook', icon: Terminal },
  { id: 'visuals', labelKey: 'navVisuals', icon: BarChart3 },
  { id: 'datasets', labelKey: 'navDatasets', icon: Database },
];

const SECONDARY_NAV: Array<{
  id: WorkspaceView;
  labelKey: 'navCompliance' | 'navMarketplace' | 'navLedger' | 'navIntegrations';
  icon: typeof Archive;
  shortcut?: string;
}> = [
  { id: 'compliance', labelKey: 'navCompliance', icon: ShieldCheck, shortcut: 'G C' },
  { id: 'marketplace', labelKey: 'navMarketplace', icon: Puzzle, shortcut: 'G P' },
  { id: 'ledger', labelKey: 'navLedger', icon: Archive },
  { id: 'integrations', labelKey: 'navIntegrations', icon: KeyRound },
];

function InstrumentMonogram() {
  return (
    <img
      src="/assets/aistudio/Glassy_DNA_Microscope_Icon_5c73fa5c.png"
      alt="Bio-Research OS logo"
      width={22}
      height={22}
      className="w-[22px] h-[22px] rounded-[4px] object-cover border border-[var(--border-hairline)] bg-[#060911] shrink-0"
    />
  );
}

export default function App() {
  const { locale, setLocale, t } = useI18n();
  const isOnline = useOnlineStatus();

  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [activeView, setActiveView] = useState<WorkspaceView>('manuscript');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [toast, setToast] = useState<string | null>(null);
  const [queuedSyncCount, setQueuedSyncCount] = useState(0);
  const [syncingQueue, setSyncingQueue] = useState(false);

  const [customPlugins, setCustomPlugins] = useState<BioPlugin[]>(() => loadCustomPlugins());
  const [enabledPluginIds, setEnabledPluginIds] = useState<string[]>(() => loadEnabledPluginIds());
  const [allowCommunityPlugins, setAllowCommunityPlugins] = useState(false);
  const allPlugins = useMemo(() => [...BUILTIN_PLUGINS, ...customPlugins], [customPlugins]);

  const snapshotToken = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('snapshot')?.trim() || '';
    return /^snp_[a-f0-9]{24,64}$/.test(raw) ? raw : null;
  }, []);

  const [selectedTarget, setSelectedTarget] = useState<InspectorTarget>(null);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState<string | null>(null);
  const [graphFilterBroken, setGraphFilterBroken] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotSeed, setCopilotSeed] = useState<string | undefined>(undefined);
  const [reportOpen, setReportOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [realOnboardingOpen, setRealOnboardingOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  const sseAbortRef = useRef<AbortController | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const pendingGKeyRef = useRef<number>(0);

  // Sync theme attribute to root element and persist in localStorage
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // localStorage unavailable
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'vellum' ? 'graphite' : 'vellum'));
  }, []);

  // Close project switcher on outside click
  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [switcherOpen]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  // Fetch server-side feature flags (e.g., ALLOW_COMMUNITY_PLUGINS)
  useEffect(() => {
    fetch('/api/config/features')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { allowCommunityPlugins?: boolean } | null) => {
        if (data && typeof data.allowCommunityPlugins === 'boolean') {
          setAllowCommunityPlugins(data.allowCommunityPlugins);
        }
      })
      .catch(() => {});
  }, []);

  const rawAuthFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...options, headers });
    },
    [token]
  );

  const authFetch = useCallback(
    async (url: string, options: RequestInit = {}, overrideToken?: string) => {
      const usedToken = overrideToken ?? token;
      const headers = new Headers(options.headers);
      if (usedToken) headers.set('Authorization', `Bearer ${usedToken}`);
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [token]
  );

  const loadWorkspace = useCallback(
    async (activeToken: string) => {
      const data = (await authFetch('/api/projects', {}, activeToken)) as {
        projects: ResearchProject[];
      };
      setProjects(data.projects);

      const params = new URLSearchParams(window.location.search);
      const inviteToken = params.get('invite');
      if (inviteToken) {
        try {
          const joined = (await authFetch(
            `/api/projects/join/${encodeURIComponent(inviteToken)}`,
            { method: 'POST' },
            activeToken
          )) as { project: ResearchProject };
          setProjects((prev) =>
            prev.some((p) => p.id === joined.project.id)
              ? prev.map((p) => (p.id === joined.project.id ? joined.project : p))
              : [joined.project, ...prev]
          );
          setActiveProjectId(joined.project.id);
          showToast(`Joined shared study ${joined.project.shortCode}`);
          return;
        } catch {
          // Ignore invalid invite tokens cleanly
        }
      }

      if (data.projects.length > 0) {
        setActiveProjectId((prev) =>
          prev && data.projects.some((p) => p.id === prev) ? prev : data.projects[0].id
        );
      }
    },
    [authFetch, showToast]
  );

  // Cache projects locally in IndexedDB for offline-first access
  useEffect(() => {
    if (projects.length > 0) {
      void cacheProjectsLocally(projects);
    }
  }, [projects]);

  // Listen to Firebase Google Auth session state (token remains strictly in-memory)
  useEffect(() => {
    return initGoogleAuth(
      (fbUser, accessToken) => {
        setGoogleEmail(fbUser.email ?? null);
        if (accessToken) setGoogleAccessToken(accessToken);
      },
      () => {
        setGoogleEmail(null);
        setGoogleAccessToken(null);
      }
    );
  }, []);

  // Load pending offline queue count
  useEffect(() => {
    void listQueuedActions().then((items) => setQueuedSyncCount(items.length));
  }, []);

  const bootstrappedRef = useRef(false);
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    let mounted = true;
    const bootstrap = async () => {
      try {
        const res = await fetch('/api/auth/demo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile: 'elena' }),
        });
        const data = (await res.json()) as { token: string; user: AuthUser };
        if (!mounted) return;
        setToken(data.token);
        setUser(data.user);
        await loadWorkspace(data.token);
      } catch (err) {
        console.warn('Offline bootstrap fallback — loading IndexedDB cache:', err);
        const cached = await loadCachedProjects();
        if (mounted && cached.length > 0) {
          setProjects(cached);
          setActiveProjectId(cached[0].id);
          setSyncState('offline');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    bootstrap();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flushOfflineQueue = useCallback(async () => {
    if (!token || !isOnline || syncingQueue) return;
    const queued = await listQueuedActions();
    if (queued.length === 0) {
      setQueuedSyncCount(0);
      return;
    }
    setSyncingQueue(true);
    let synced = 0;
    try {
      for (const item of queued) {
        if (item.type === 'negative_result') {
          try {
            const data = await authFetch(`/api/projects/${item.projectId}/negative-results`, {
              method: 'POST',
              body: JSON.stringify(item.payload),
            });
            setProjects((prev) => prev.map((p) => (p.id === data.project.id ? data.project : p)));
            await removeQueuedAction(item.id);
            synced += 1;
          } catch {
            // Keep queued for next reconnect attempt
          }
        }
      }
      const remaining = await listQueuedActions();
      setQueuedSyncCount(remaining.length);
      if (synced > 0) {
        showToast(`Synced ${synced} offline action${synced === 1 ? '' : 's'} to server`);
      }
    } finally {
      setSyncingQueue(false);
    }
  }, [authFetch, isOnline, showToast, syncingQueue, token]);

  useEffect(() => {
    if (isOnline && token) {
      void flushOfflineQueue();
    }
  }, [flushOfflineQueue, isOnline, token]);

  // Header-authenticated SSE live sync (no JWT in query string)
  useEffect(() => {
    if (!token || !activeProjectId) return;
    sseAbortRef.current?.abort();

    const controller = new AbortController();
    sseAbortRef.current = controller;
    let reconnectTimer: number | undefined;
    let cancelled = false;

    const connectStream = async () => {
      if (cancelled) return;
      setSyncState('connecting');
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(activeProjectId)}/events`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'text/event-stream',
            },
            signal: controller.signal,
          }
        );

        if (!res.ok || !res.body) {
          throw new Error(`SSE stream failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx !== -1) {
            const rawBlock = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            sepIdx = buffer.indexOf('\n\n');

            let eventType = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split('\n')) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (eventType === 'connected') {
              setSyncState('live');
            } else if (eventType === 'project_updated' && dataLines.length > 0) {
              try {
                const updated = JSON.parse(dataLines.join('\n')) as ResearchProject;
                setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
              } catch {
                // Ignore malformed SSE payload
              }
            }
          }
        }
        if (!cancelled) {
          setSyncState('offline');
          reconnectTimer = window.setTimeout(connectStream, 3000);
        }
      } catch (err) {
        if (controller.signal.aborted || cancelled) return;
        console.warn('SSE stream disconnected:', err);
        setSyncState('offline');
        reconnectTimer = window.setTimeout(connectStream, 3000);
      }
    };

    connectStream();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      controller.abort();
    };
  }, [token, activeProjectId]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const stats = useMemo(
    () => (activeProject ? selectProjectStats(activeProject) : null),
    [activeProject]
  );

  // Ordered stepping sequence for J/K keyboard navigation
  const steppableTargets = useMemo<InspectorTarget[]>(() => {
    if (!activeProject) return [];
    const claims: InspectorTarget[] = activeProject.nodes
      .filter((n) => n.type === 'claim')
      .map((n) => ({ kind: 'node', id: n.id }));
    const genes: InspectorTarget[] = [...activeProject.degResults]
      .sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange))
      .slice(0, 12)
      .map((g) => ({ kind: 'gene', gene: g.gene }));
    if (activeView === 'visuals') return genes;
    return [...claims, ...genes];
  }, [activeProject, activeView]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      // Cmd/Ctrl + K -> Command Palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }

      // Cmd/Ctrl + / -> Co-Pilot Drawer
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setCopilotOpen((v) => !v);
        return;
      }

      // Escape closes topmost layer
      if (e.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
        } else if (switcherOpen) {
          setSwitcherOpen(false);
        } else if (reportOpen) {
          setReportOpen(false);
        } else if (uploadOpen) {
          setUploadOpen(false);
        } else if (newProjectOpen) {
          setNewProjectOpen(false);
        } else if (templatesOpen) {
          setTemplatesOpen(false);
        } else if (inviteOpen) {
          setInviteOpen(false);
        } else if (authOpen) {
          setAuthOpen(false);
        } else if (copilotOpen) {
          setCopilotOpen(false);
        } else if (selectedTarget) {
          setSelectedTarget(null);
        }
        return;
      }

      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) return;

      const lower = e.key.toLowerCase();
      const now = Date.now();

      // G -> E (Evidence Graph) / G -> M (Manuscript) / G -> C (Compliance) / G -> P (Plugins)
      if (lower === 'g') {
        pendingGKeyRef.current = now;
        return;
      }
      if (now - pendingGKeyRef.current < 900) {
        if (lower === 'e') {
          e.preventDefault();
          setActiveView('graph');
          pendingGKeyRef.current = 0;
          return;
        }
        if (lower === 'm') {
          e.preventDefault();
          setActiveView('manuscript');
          pendingGKeyRef.current = 0;
          return;
        }
        if (lower === 'c') {
          e.preventDefault();
          setActiveView('compliance');
          pendingGKeyRef.current = 0;
          return;
        }
        if (lower === 'p') {
          e.preventDefault();
          setActiveView('marketplace');
          pendingGKeyRef.current = 0;
          return;
        }
      }

      // J / K step through claims or genes
      if ((lower === 'j' || lower === 'k') && steppableTargets.length > 0 && !paletteOpen) {
        e.preventDefault();
        const currentIdx = steppableTargets.findIndex((item) => {
          if (!item || !selectedTarget) return false;
          if (item.kind !== selectedTarget.kind) return false;
          return item.kind === 'node'
            ? item.id === (selectedTarget as { kind: 'node'; id: string }).id
            : item.gene === (selectedTarget as { kind: 'gene'; gene: string }).gene;
        });
        const delta = lower === 'j' ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? delta > 0
              ? 0
              : steppableTargets.length - 1
            : (currentIdx + delta + steppableTargets.length) % steppableTargets.length;
        setSelectedTarget(steppableTargets[nextIdx]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    authOpen,
    copilotOpen,
    inviteOpen,
    newProjectOpen,
    paletteOpen,
    reportOpen,
    selectedTarget,
    steppableTargets,
    switcherOpen,
    templatesOpen,
    uploadOpen,
  ]);

  const replaceProject = useCallback((updated: ResearchProject) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  const handleInspectNode = useCallback((nodeId: string) => {
    setSelectedTarget({ kind: 'node', id: nodeId });
  }, []);

  const handleInspectGene = useCallback((gene: string) => {
    setSelectedTarget({ kind: 'gene', gene });
  }, []);

  const handleTraceLineage = useCallback((nodeId: string) => {
    setGraphFilterBroken(false);
    setGraphFocusNodeId(nodeId);
    setActiveView('graph');
  }, []);

  const handleOpenHealthFilter = useCallback(() => {
    setGraphFocusNodeId(null);
    setGraphFilterBroken(true);
    setActiveView('graph');
  }, []);

  const handleRunPipeline = async (params: {
    inputDatasetId?: string;
    lfcThreshold: number;
    padjThreshold: number;
    minPhred?: number;
  }) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch(`/api/projects/${activeProject.id}/pipelines/run`, {
        method: 'POST',
        body: JSON.stringify(params),
      });
      replaceProject(data.project);
      showToast(
        data.invalidationSummary
          ? `Run ${data.run.id}: ${data.invalidationSummary}`
          : `Pipeline run ${data.run.id} completed and committed to graph.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Pipeline execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveYaml = async (pipeId: string, yaml: string) => {
    if (!activeProject) return;
    const data = await authFetch(`/api/projects/${activeProject.id}/pipelines/${pipeId}`, {
      method: 'PUT',
      body: JSON.stringify({ yaml }),
    });
    replaceProject(data.project);
    if (data.invalidationSummary) showToast(data.invalidationSummary);
  };

  const handleMultiverseUpdate = async (payload: {
    statMethod: 'welch_log2cpm' | 'wilcoxon_ranksum';
    excludedReplicates: string[];
  }) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch(`/api/projects/${activeProject.id}/multiverse`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      replaceProject(data.project);
      if (data.invalidationSummary) showToast(data.invalidationSummary);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Multiverse re-analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveNegativeResult = async (payload: {
    kind: NegativeResultEntry['kind'];
    title: string;
    rationale: string;
    evidenceIds: string[];
  }) => {
    if (!activeProject) return;
    if (!isOnline) {
      await enqueueOfflineAction({
        id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'negative_result',
        projectId: activeProject.id,
        payload,
        createdAt: new Date().toISOString(),
        attempts: 0,
      });
      const queued = await listQueuedActions();
      setQueuedSyncCount(queued.length);
      showToast('Offline — saved to local sync queue (will sync on reconnect)');
      return;
    }
    const data = await authFetch(`/api/projects/${activeProject.id}/negative-results`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
    showToast(`Archived negative result [${data.entry.id}]`);
  };

  const handleAcknowledgeAlert = async (entryId: string) => {
    if (!activeProject) return;
    const data = await authFetch(
      `/api/projects/${activeProject.id}/negative-results/${encodeURIComponent(entryId)}/acknowledge`,
      { method: 'POST' }
    );
    replaceProject(data.project);
    showToast(`Acknowledged alert [${entryId}]`);
  };

  const handleLockBaseline = async (label: string) => {
    if (!activeProject) return;
    const data = await authFetch(`/api/projects/${activeProject.id}/drift/baseline`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    });
    replaceProject(data.project);
    showToast(`Locked provenance baseline "${data.baseline.label}"`);
  };

  const handleIngestClientRun = async (payload: Record<string, unknown>) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch(`/api/projects/${activeProject.id}/provenance/ingest-client-run`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      replaceProject(data.project);
      if (data.nodeId) {
        showToast(`Logged verified WASM provenance node [${data.nodeId}]`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to log client execution provenance.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunGraphQuery = async (
    queryType: GraphQueryResult['queryType'],
    targetNodeId?: string
  ): Promise<GraphQueryResult> => {
    if (!activeProject) throw new Error('No active project');
    const data = await authFetch(`/api/projects/${activeProject.id}/graph/query`, {
      method: 'POST',
      body: JSON.stringify({ queryType, targetNodeId }),
    });
    return data.result as GraphQueryResult;
  };

  const handleAddGraphNode = async (payload: {
    type: 'claim' | 'publication';
    label: string;
    description: string;
    evidenceId?: string;
    doi?: string;
    pmid?: string;
    assertion?: ClaimAssertion;
  }) => {
    if (!activeProject) return;
    const data = await authFetch(`/api/projects/${activeProject.id}/graph/nodes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
  };

  const handleAttemptDeleteNode = async (nodeId: string): Promise<{ ok: boolean; message: string }> => {
    if (!activeProject) return { ok: false, message: 'No active project.' };
    try {
      const data = await authFetch(`/api/projects/${activeProject.id}/graph/nodes/${nodeId}`, {
        method: 'DELETE',
      });
      replaceProject(data.project);
      return { ok: true, message: `Removed non-immutable node ${nodeId}.` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Immutable provenance guard blocked deletion.',
      };
    }
  };

  const handleSendCopilot = async (prompt: string, mode: CopilotMode) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch('/api/copilot/chat', {
        method: 'POST',
        body: JSON.stringify({ projectId: activeProject.id, prompt, mode }),
      });
      replaceProject(data.project);
    } finally {
      setBusy(false);
    }
  };

  const handleLookupConnector = useCallback(
    async (source: BioConnectorSource, query: string): Promise<BioConnectorResponse> => {
      const qs = new URLSearchParams({ source, query });
      return (await authFetch(`/api/connectors/lookup?${qs.toString()}`)) as BioConnectorResponse;
    },
    [authFetch]
  );

  const handleListApiKeys = useCallback(async (): Promise<ApiKeySummary[]> => {
    const data = (await authFetch('/api/api-keys')) as { keys: ApiKeySummary[] };
    return data.keys;
  }, [authFetch]);

  const handleCreateApiKey = useCallback(
    async (payload: {
      name: string;
      scopes: ApiKeyScope[];
    }): Promise<{ summary: ApiKeySummary; secret: string }> => {
      const data = (await authFetch('/api/api-keys', {
        method: 'POST',
        body: JSON.stringify(payload),
      })) as { summary: ApiKeySummary; secret: string };
      showToast(`Created API key "${data.summary.name}"`);
      return data;
    },
    [authFetch, showToast]
  );

  const handleRevokeApiKey = useCallback(
    async (keyId: string): Promise<void> => {
      await authFetch(`/api/api-keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' });
      showToast('API key revoked');
    },
    [authFetch, showToast]
  );

  const handleUploadDataset = async (payload: { name: string; description: string; content: string }) => {
    if (!activeProject) return;
    const data = await authFetch(`/api/projects/${activeProject.id}/files`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
    if (data.reanalyzedGenes && data.reanalyzedGenes > 0) {
      showToast(
        `Uploaded ${data.dataset.id} (${data.reanalyzedGenes} genes analyzed) · ${data.invalidationSummary ?? 'live updated'}`
      );
    } else {
      showToast(`Registered dataset ${data.dataset.id} (${data.dataset.name})`);
    }
  };

  const handleCreateProject = async (payload: {
    title: string;
    researchQuestion: string;
    organism: string;
    assay: string;
    tags: string[];
  }) => {
    const data = await authFetch('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setProjects((prev) => [data.project, ...prev]);
    setActiveProjectId(data.project.id);
    setSelectedTarget(null);
    setActiveView('manuscript');
    showToast(`Created study ${data.project.id}`);
  };

  const handleInvite = async (payload: { name: string; email: string; role: AuthUser['role'] }) => {
    if (!activeProject) return '';
    const data = await authFetch(`/api/projects/${activeProject.id}/invite`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
    showToast(`Invited ${payload.name} to ${activeProject.shortCode}`);
    return data.inviteUrl as string;
  };

  const handleLogin = async (email: string, password: string) => {
    const data = await authFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(data.token);
    setUser(data.user);
    await loadWorkspace(data.token);
    showToast(`Signed in as ${data.user.name}`);
  };

  const handleRegister = async (
    name: string,
    email: string,
    password: string,
    role: AuthUser['role']
  ) => {
    const data = await authFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, role }),
    });
    setToken(data.token);
    setUser(data.user);
    await loadWorkspace(data.token);
    showToast(`Created researcher account for ${data.user.name}`);
  };

  const handleSwitchDemo = async (profile: 'elena' | 'marcus') => {
    const data = await authFetch('/api/auth/demo', {
      method: 'POST',
      body: JSON.stringify({ profile }),
    });
    setToken(data.token);
    setUser(data.user);
    await loadWorkspace(data.token);
    showToast(`Switched session to ${data.user.name}`);
  };

  const handleGoogleLogin = async (): Promise<boolean> => {
    const signInResult = await signInWithGoogleDrive();
    if (!signInResult) {
      showToast('Google sign-in cancelled.');
      return false;
    }
    const { user: fbUser, accessToken } = signInResult;
    setGoogleAccessToken(accessToken);
    setGoogleEmail(fbUser.email ?? null);
    const data = await authFetch('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    });
    setToken(data.token);
    setUser(data.user);
    await loadWorkspace(data.token);
    showToast(`Signed in with Google as ${data.user.name}`);
    return true;
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogle();
    clearGoogleDriveAccessToken();
    setGoogleAccessToken(null);
    setGoogleEmail(null);
    showToast('Disconnected Google Drive');
  };

  const handleGoogleTokenExpired = useCallback(() => {
    clearGoogleDriveAccessToken();
    setGoogleAccessToken(null);
  }, []);

  const handleCreateFromTemplate = async (template: StudyTemplate) => {
    const created = (await authFetch('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        title: template.title,
        researchQuestion: template.researchQuestion,
        organism: template.organism,
        assay: template.assay,
        tags: [...template.tags, 'template', 'synthetic-demo'],
      }),
    })) as { project: ResearchProject };

    const uploaded = (await authFetch(`/api/projects/${created.project.id}/files`, {
      method: 'POST',
      body: JSON.stringify({
        name: template.datasetName,
        description: `SYNTHETIC DEMO FIXTURE — ${template.datasetDescription}`,
        content: template.csvContent,
      }),
    })) as { project: ResearchProject };

    setProjects((prev) => [uploaded.project, ...prev]);
    setActiveProjectId(uploaded.project.id);
    setSelectedTarget(null);
    setActiveView('visuals');
    showToast(`Launched template study ${uploaded.project.shortCode}`);
  };

  const handleTogglePlugin = useCallback(
    (id: string) => {
      const plugin = allPlugins.find((p) => p.id === id);
      const alreadyEnabled = enabledPluginIds.includes(id);
      if (!alreadyEnabled && plugin) {
        const guard = canEnablePlugin(plugin, allowCommunityPlugins);
        if (!guard.allowed) {
          showToast(guard.reason || 'Community plugins are disabled.');
          return;
        }
      }
      setEnabledPluginIds((prev) => {
        const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
        saveEnabledPluginIds(next);
        return next;
      });
    },
    [allPlugins, allowCommunityPlugins, enabledPluginIds, showToast]
  );

  const handleAddCustomPlugin = useCallback(
    (plugin: BioPlugin) => {
      const guard = canEnablePlugin(plugin, allowCommunityPlugins);
      if (!guard.allowed) {
        showToast(guard.reason || 'Custom community plugins are disabled.');
        return;
      }
      setCustomPlugins((prev) => {
        const next = [plugin, ...prev];
        saveCustomPlugins(next);
        return next;
      });
      setEnabledPluginIds((prev) => {
        const next = prev.includes(plugin.id) ? prev : [...prev, plugin.id];
        saveEnabledPluginIds(next);
        return next;
      });
      showToast(`Installed custom plugin "${plugin.name}"`);
    },
    [allowCommunityPlugins, showToast]
  );

  const handleRemoveCustomPlugin = useCallback(
    (id: string) => {
      setCustomPlugins((prev) => {
        const next = prev.filter((p) => p.id !== id);
        saveCustomPlugins(next);
        return next;
      });
      setEnabledPluginIds((prev) => {
        const next = prev.filter((item) => item !== id);
        saveEnabledPluginIds(next);
        return next;
      });
      showToast('Removed custom plugin');
    },
    [showToast]
  );

  const handleFetchAuditLogs = useCallback(async () => {
    return (await authFetch('/api/compliance/audit')) as {
      entries: Array<{
        seq: number;
        id: string;
        timestamp: string;
        actorId: string;
        actorName: string;
        action: string;
        resource: string;
        detail: string;
        prevHash: string;
        entryHash: string;
      }>;
      verification: {
        valid: boolean;
        totalEntries: number;
        headHash: string;
        brokenAtSeq: number | null;
        checkedAt: string;
      };
    };
  }, [authFetch]);

  const handleExportGdprData = useCallback(async () => {
    return (await authFetch('/api/compliance/gdpr/export')) as Record<string, unknown>;
  }, [authFetch]);

  const handleEraseAccount = useCallback(
    async (confirmPhrase: string) => {
      await authFetch('/api/compliance/gdpr/erase', {
        method: 'POST',
        body: JSON.stringify({ confirmPhrase }),
      });
      showToast('Account anonymized & API keys revoked');
      await handleSwitchDemo('elena');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authFetch, showToast]
  );

  const initials = useMemo(() => {
    if (!user?.name) return 'OS';
    const parts = user.name.replace(/^Dr\.\s*/i, '').trim().split(/\s+/);
    return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || 'OS';
  }, [user]);

  const syncDotColor =
    syncState === 'live'
      ? 'var(--status-valid)'
      : syncState === 'connecting'
        ? 'var(--status-stale)'
        : 'var(--status-invalid)';

  const handleTableSync = useCallback(
    async (payload: {
      cellId: string;
      title: string;
      tableData: { name: string; columns: string[]; rows: string[][]; description?: string };
    }) => {
      if (!activeProjectId) return;
      const res = (await authFetch(`/api/projects/${activeProjectId}/notebook/table-sync`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })) as { project: ResearchProject; staleCellIds: string[]; staleClaimIds: string[] };
      setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
      showToast(
        `Synced "${payload.tableData.name}" · marked ${res.staleCellIds.length} cells & ${res.staleClaimIds.length} claims STALE`
      );
    },
    [activeProjectId, authFetch, showToast]
  );

  const handleCreateShareSnapshot = useCallback(
    async (includeRawReads: boolean): Promise<ShareSnapshot> => {
      if (!activeProjectId) throw new Error('No active project selected.');
      const res = (await authFetch(`/api/projects/${activeProjectId}/share-snapshots`, {
        method: 'POST',
        body: JSON.stringify({ includeRawReads }),
      })) as { snapshot: ShareSnapshot };
      showToast(`Created immutable share snapshot ${res.snapshot.id}`);
      return res.snapshot;
    },
    [activeProjectId, authFetch, showToast]
  );

  const handleListShareSnapshots = useCallback(async (): Promise<
    Array<Omit<ShareSnapshot, 'payload'>>
  > => {
    if (!activeProjectId) return [];
    const res = (await authFetch(`/api/projects/${activeProjectId}/share-snapshots`)) as {
      snapshots: Array<Omit<ShareSnapshot, 'payload'>>;
    };
    return res.snapshots ?? [];
  }, [activeProjectId, authFetch]);

  const handleRevokeShareSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!activeProjectId) return;
      await authFetch(`/api/projects/${activeProjectId}/share-snapshots/${snapshotId}`, {
        method: 'DELETE',
      });
      showToast(`Revoked share snapshot ${snapshotId}`);
    },
    [activeProjectId, authFetch, showToast]
  );

  // Public read-only verifiable artifact snapshot view (no login required)
  if (snapshotToken) {
    return (
      <Suspense
        fallback={
          <div className="min-h-[100dvh] flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--ink-muted)] font-mono text-[12px]">
            Loading verified artifact snapshot…
          </div>
        }
      >
        <ShareSnapshotView token={snapshotToken} />
      </Suspense>
    );
  }

  if (loading) {
    return (
      <div className="h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden">
        <div className="h-10 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] px-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <InstrumentMonogram />
            <div className="skeleton-line h-3 w-36 rounded-[2px]" />
          </div>
          <div className="skeleton-line h-5 w-48 rounded-[2px]" />
          <div className="skeleton-line h-5 w-32 rounded-[2px]" />
        </div>
        <div className="flex-1 flex overflow-hidden">
          <div className="hidden md:block w-[256px] border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton-line h-4 rounded-[2px]" style={{ width: `${70 + (i % 3) * 10}%` }} />
            ))}
          </div>
          <div className="flex-1 p-10 space-y-5 max-w-2xl">
            <div className="skeleton-line h-8 w-3/4 rounded-[2px]" />
            <div className="skeleton-line h-4 w-full rounded-[2px]" />
            <div className="skeleton-line h-4 w-5/6 rounded-[2px]" />
            <div className="skeleton-line h-4 w-2/3 rounded-[2px]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-hidden">
      {/* Keyboard skip link for accessibility */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-3 focus:py-1.5 focus:rounded-md focus:bg-[var(--ink-primary)] focus:text-[var(--bg-canvas)] focus:text-[12px] focus:font-medium"
      >
        {t.skipToMain}
      </a>

      {/* 48px Simplified Top Bar */}
      <header className="h-[var(--topbar-height)] shrink-0 z-30 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
        {/* Left: Monogram + Breadcrumb Project Switcher */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 max-w-[52%] sm:max-w-[44%]">
          <button
            type="button"
            onClick={() => setActiveView('manuscript')}
            title="Bio-Research OS — Manuscript"
            className="inline-flex items-center gap-1.5 text-[var(--ink-primary)] hover:opacity-80 cursor-pointer shrink-0 instrument-ease"
          >
            <InstrumentMonogram />
            <span className="hidden sm:inline text-[13px] font-semibold tracking-[-0.02em] whitespace-nowrap">
              Bio-Research OS
            </span>
          </button>

          {activeProject && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
              <div ref={switcherRef} className="relative min-w-0">
                <button
                  type="button"
                  aria-label="Switch active project"
                  aria-expanded={switcherOpen}
                  title={`${activeProject.shortCode} — ${activeProject.title}`}
                  onClick={() => setSwitcherOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[2px] text-[12px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] max-w-full cursor-pointer instrument-ease"
                >
                  <span className="font-mono text-[var(--ink-muted)] shrink-0">
                    {activeProject.shortCode}
                  </span>
                  <span className="hidden lg:inline text-[var(--ink-muted)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="hidden lg:inline truncate text-[var(--ink-secondary)] max-w-[260px]">
                    {activeProject.title}
                  </span>
                  <ChevronDown className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />
                </button>

                {switcherOpen && (
                  <div
                    role="menu"
                    aria-label="Research projects"
                    className="absolute left-0 top-full mt-1 w-[420px] max-w-[92vw] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] z-50 overflow-hidden"
                  >
                    <div className="px-3 py-2 border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--ink-muted)]">
                      Switch Study
                    </div>
                    <div className="max-h-[260px] overflow-y-auto py-1">
                      {projects.map((p) => {
                        const isActive = p.id === activeProject.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="menuitem"
                            title={`${p.shortCode} · ${p.title}`}
                            onClick={() => {
                              setActiveProjectId(p.id);
                              setSelectedTarget(null);
                              setGraphFocusNodeId(null);
                              setSwitcherOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 flex flex-col gap-0.5 cursor-pointer instrument-ease ${
                              isActive
                                ? 'bg-[var(--bg-hover)] text-[var(--ink-primary)]'
                                : 'hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[12px] text-[var(--ink-primary)]">
                                {p.shortCode}
                              </span>
                              <span className="text-[12px] text-[var(--ink-muted)] font-mono">
                                {p.assay}
                              </span>
                            </div>
                            <span className="text-[13px] leading-snug text-[var(--ink-primary)]">
                              {p.title}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="border-t border-[var(--border-hairline)] p-1.5 flex items-center gap-1 bg-[var(--bg-panel)]">
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          setNewProjectOpen(true);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] cursor-pointer instrument-ease"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        New Study
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          setTemplatesOpen(true);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {t.actionTemplates}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          setInviteOpen(true);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        {t.actionInvite}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Center: Live Epistemic Health Pill */}
        {stats && (
          <button
            type="button"
            onClick={handleOpenHealthFilter}
            title="Click to filter Evidence Graph to drifted and broken nodes"
            className="hidden md:inline-flex items-center gap-2 px-2.5 py-0.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] font-mono text-[12px] tabular-nums whitespace-nowrap shrink-0 cursor-pointer instrument-ease"
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{
                backgroundColor:
                  stats.invalidatedClaims > 0
                    ? 'var(--status-invalid)'
                    : stats.staleClaims > 0
                      ? 'var(--status-stale)'
                      : 'var(--status-valid)',
              }}
              aria-hidden="true"
            />
            <span className="text-[var(--status-valid)]">{stats.validClaims} {t.statusValid}</span>
            <span className="text-[var(--ink-muted)]" aria-hidden="true">·</span>
            <span className={stats.staleClaims > 0 ? 'text-[var(--status-stale)]' : 'text-[var(--ink-muted)]'}>
              {stats.staleClaims} {t.statusDrifted}
            </span>
            <span className="text-[var(--ink-muted)]" aria-hidden="true">·</span>
            <span className={stats.invalidatedClaims > 0 ? 'text-[var(--status-invalid)]' : 'text-[var(--ink-muted)]'}>
              {stats.invalidatedClaims} {t.statusBroken}
            </span>
          </button>
        )}

        {/* Right: ⌘K, Language, Theme, Run, Export, Avatar */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={t.searchPlaceholder}
            title="Command Palette (⌘K)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-md cursor-pointer instrument-ease"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline font-mono">⌘K</span>
          </button>

          <label className="hidden sm:inline-flex items-center gap-1 px-2 py-1 text-[12px] text-[var(--ink-muted)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-md">
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t.languageLabel}</span>
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as LocaleCode)}
              aria-label={t.languageLabel}
              className="bg-transparent text-[11.5px] font-mono text-[var(--ink-primary)] focus:outline-none cursor-pointer"
            >
              {LOCALE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.short}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`${t.themeLabel}: ${theme === 'vellum' ? 'Dark' : 'Light'}`}
            title={t.themeLabel}
            className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease"
          >
            {theme === 'vellum' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>

          <button
            type="button"
            disabled={!activeProject || busy}
            onClick={() => handleRunPipeline({ lfcThreshold: 1.0, padjThreshold: 0.05 })}
            title="Execute default pipeline run"
            className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] disabled:opacity-40 rounded-md cursor-pointer instrument-ease whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            {t.actionRun}
          </button>

          <button
            type="button"
            disabled={!activeProject}
            onClick={() => setReportOpen(true)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-md cursor-pointer instrument-ease whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.actionExport}</span>
          </button>

          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            aria-label={`${t.accountLabel}: ${user?.name ?? 'Sign In'}`}
            title={user ? `${user.name} (${user.role})` : 'Sign In'}
            className="w-7 h-7 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-mono text-[11px] font-medium inline-flex items-center justify-center hover:border-[var(--accent-focus)] cursor-pointer instrument-ease shrink-0"
          >
            {initials}
          </button>
        </div>
      </header>

      {/* Non-intrusive Offline / Pending Sync Banner */}
      {(!isOnline || queuedSyncCount > 0) && (
        <div
          role="status"
          aria-live="polite"
          className="shrink-0 px-4 py-1.5 border-b border-[var(--border-hairline)] bg-[var(--status-stale-bg)] text-[12px] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="inline-flex items-center gap-2 text-[var(--ink-primary)]">
            <WifiOff className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--status-stale)' }} />
            <span>
              {!isOnline
                ? t.offlineBanner
                : `${queuedSyncCount} ${t.queuedLabel} offline change${queuedSyncCount === 1 ? '' : 's'} ready to sync`}
            </span>
          </div>
          {isOnline && queuedSyncCount > 0 && (
            <button
              type="button"
              disabled={syncingQueue}
              onClick={() => void flushOfflineQueue()}
              className="inline-flex items-center gap-1 font-medium text-[var(--accent-focus)] hover:underline cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${syncingQueue ? 'animate-spin' : ''}`} />
              {t.syncNow}
            </button>
          )}
        </div>
      )}

      {/* Mobile Navigation Strip */}
      <nav
        aria-label="Mobile workspace navigation"
        className="md:hidden shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] px-3 py-1.5 flex items-center gap-1 overflow-x-auto"
      >
        {[...PRIMARY_NAV, ...SECONDARY_NAV].map((item) => {
          const active = activeView === item.id;
          const label = t[item.labelKey];
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                setGraphFilterBroken(false);
                setActiveView(item.id);
              }}
              className={`px-2.5 py-1 text-[12px] font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer instrument-ease ${
                active
                  ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </nav>

      {/* 3-Surface Body: Left Spine Rail + Main Canvas + Contextual Right Inspector */}
      <div
        className={`flex-1 min-h-0 flex overflow-hidden instrument-panel-ease ${
          copilotOpen ? 'xl:pr-[420px]' : ''
        }`}
      >
        {/* Left Spine Rail (268px expanded / 52px icon mode) */}
        <aside
          aria-label="Primary workspace navigation"
          style={{ width: railCollapsed ? 52 : 268 }}
          className="hidden md:flex shrink-0 flex-col bg-[var(--bg-panel)] border-r border-[var(--border-hairline)] select-none instrument-panel-ease"
        >
          <div className="flex-1 py-3 overflow-y-auto flex flex-col">
            {!railCollapsed && (
              <div className="px-3.5 pb-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                {t.navResearch}
              </div>
            )}
            <div className="space-y-0.5 px-2">
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                const label = t[item.labelKey];
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    title={label}
                    onClick={() => {
                      if (item.id === 'graph') setGraphFilterBroken(false);
                      setActiveView(item.id);
                    }}
                    className={`relative w-full h-8 flex items-center gap-2 text-[13px] rounded-md cursor-pointer instrument-ease ${
                      railCollapsed ? 'justify-center px-0' : 'px-2'
                    } ${
                      active
                        ? 'text-[var(--ink-primary)] font-medium bg-[var(--bg-hover)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]/60'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    {!railCollapsed && (
                      <>
                        <span className="whitespace-nowrap min-w-0 flex-1 text-left">{label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0 pl-1">
                            {item.shortcut}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="my-3 mx-3 border-t border-[var(--border-hairline)]" />

            {!railCollapsed && (
              <div className="px-3.5 pb-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                {t.navOperations}
              </div>
            )}
            <div className="space-y-0.5 px-2">
              {SECONDARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                const label = t[item.labelKey];
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    title={label}
                    onClick={() => setActiveView(item.id)}
                    className={`relative w-full h-8 flex items-center gap-2 text-[13px] rounded-md cursor-pointer instrument-ease ${
                      railCollapsed ? 'justify-center px-0' : 'px-2'
                    } ${
                      active
                        ? 'text-[var(--ink-primary)] font-medium bg-[var(--bg-hover)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]/60'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    {!railCollapsed && (
                      <>
                        <span className="whitespace-nowrap min-w-0 flex-1 text-left">{label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-[10.5px] text-[var(--ink-muted)] shrink-0 pl-1">
                            {item.shortcut}
                          </span>
                        )}
                        {item.id === 'ledger' &&
                          activeProject &&
                          (() => {
                            const unack = (activeProject.discardedBranches ?? []).filter(
                              (e) => e.autoGenerated && !e.acknowledged
                            ).length;
                            if (unack === 0) return null;
                            return (
                              <span
                                className="font-mono text-[10.5px] px-1.5 py-0.2 rounded-sm border shrink-0 tabular-nums"
                                style={{
                                  color: 'var(--status-stale)',
                                  borderColor: 'var(--status-stale)',
                                  backgroundColor: 'var(--status-stale-bg)',
                                }}
                                title={`${unack} unacknowledged drift alert${unack === 1 ? '' : 's'}`}
                              >
                                {unack}
                              </span>
                            );
                          })()}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Pinned: Install App + Co-Pilot + Sync + Collapse Toggle */}
          <div className="border-t border-[var(--border-hairline)] py-2 px-2 space-y-1">
            <div className={railCollapsed ? 'flex justify-center' : 'px-1'}>
              <PWAInstallButton />
            </div>

            <button
              type="button"
              onClick={() => setCopilotOpen((v) => !v)}
              title={`${t.navCopilot} (⌘/)`}
              className={`w-full h-8 flex items-center gap-2.5 text-[13px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease ${
                railCollapsed ? 'justify-center px-0' : 'px-2.5'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              {!railCollapsed && (
                <>
                  <span className="flex-1 text-left">{t.navCopilot}</span>
                  <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">⌘/</span>
                </>
              )}
            </button>

            <div
              className={`h-7 flex items-center text-[12px] text-[var(--ink-muted)] ${
                railCollapsed ? 'justify-center px-0' : 'justify-between px-3.5'
              }`}
            >
              <div
                className="inline-flex items-center gap-2"
                title={`Sync: ${syncState} · Build ${import.meta.env.VITE_GIT_SHA ?? 'unknown'} (${import.meta.env.VITE_BUILD_TIME ?? 'dev'})`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    syncState === 'live' ? 'animate-pulse' : ''
                  }`}
                  style={{ backgroundColor: syncDotColor }}
                  aria-hidden="true"
                />
                {!railCollapsed && (
                  <span className="font-mono">
                    Sync: <span className="text-[var(--ink-secondary)]">{syncState}</span>
                  </span>
                )}
              </div>

              {!railCollapsed && (
                <button
                  type="button"
                  onClick={() => setRailCollapsed(true)}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded-[2px] cursor-pointer instrument-ease"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {railCollapsed && (
              <button
                type="button"
                onClick={() => setRailCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="w-full h-7 flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer instrument-ease"
              >
                <PanelLeftOpen className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </aside>

        {/* Main Canvas */}
        <main
          id="main-content"
          role="main"
          tabIndex={-1}
          className="flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)] focus:outline-none flex flex-col"
        >
          {activeProject?.isDemoFixture && (
            <div
              className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-2 border-b border-amber-500/40 bg-amber-500/10 text-[11.5px] text-amber-950 dark:text-amber-200"
              data-testid="demo-sandbox-banner"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 border border-amber-600/40 rounded-[2px] bg-amber-500/15 whitespace-nowrap">
                  SYNTHETIC DEMO FIXTURE
                </span>
                <span className="text-[var(--ink-secondary)] dark:text-amber-100/90">
                  Sandbox mode using synthetic fixture datasets (DS-001, DS-002). Upload your raw counts to start a real study.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRealOnboardingOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[2px] bg-[var(--ink-primary)] text-[var(--bg-canvas)] font-mono text-[11px] font-medium hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
              >
                Start Real Project (Upload Counts)
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-hidden">
          {activeProject ? (
            <>
              {activeView === 'manuscript' && (
                <ManuscriptView
                  project={activeProject}
                  selectedTarget={selectedTarget}
                  onSelectTarget={setSelectedTarget}
                  onNavigate={(view) => {
                    if (view === 'graph') setGraphFilterBroken(false);
                    setActiveView(view);
                  }}
                  onOpenCopilot={() => setCopilotOpen(true)}
                />
              )}
              <Suspense
                fallback={
                  <div
                    className="h-full min-h-[320px] flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--ink-muted)] font-mono text-[12px]"
                    role="status"
                    aria-live="polite"
                  >
                    Loading workspace module…
                  </div>
                }
              >
                {activeView === 'graph' && (
                  <KnowledgeGraphView
                    project={activeProject}
                    focusNodeId={graphFocusNodeId}
                    filterBrokenOnly={graphFilterBroken}
                    onClearFilter={() => setGraphFilterBroken(false)}
                    onInspectNode={handleInspectNode}
                    onRunQuery={handleRunGraphQuery}
                    onAddNode={handleAddGraphNode}
                    onArchiveNegativeResult={handleArchiveNegativeResult}
                    onAttemptDelete={handleAttemptDeleteNode}
                  />
                )}
                {activeView === 'pipelines' && (
                  <PipelineView
                    project={activeProject}
                    onRunPipeline={handleRunPipeline}
                    onSaveYaml={handleSaveYaml}
                    onIngestClientRun={handleIngestClientRun}
                    onInspectNode={handleInspectNode}
                    onMultiverseUpdate={handleMultiverseUpdate}
                    onOpenDatasets={() => setActiveView('datasets')}
                    busy={busy}
                  />
                )}
                {activeView === 'notebook' && (
                  <NotebookView
                    project={activeProject}
                    onIngestClientRun={handleIngestClientRun}
                    onTableSync={handleTableSync}
                    onInspectNode={handleInspectNode}
                    onNavigateVisuals={() => setActiveView('visuals')}
                    busy={busy}
                  />
                )}
                {activeView === 'visuals' && (
                  <VisualsView
                    project={activeProject}
                    selectedGene={selectedTarget?.kind === 'gene' ? selectedTarget.gene : null}
                    onInspectGene={handleInspectGene}
                    onInspectNode={handleInspectNode}
                    onMultiverseUpdate={handleMultiverseUpdate}
                    busy={busy}
                    plugins={allPlugins}
                    enabledPluginIds={enabledPluginIds}
                    onManagePlugins={() => setActiveView('marketplace')}
                    onOpenDatasets={() => setActiveView('datasets')}
                  />
                )}
                {activeView === 'datasets' && (
                  <DatasetsView
                    project={activeProject}
                    onUploadClick={() => setUploadOpen(true)}
                    onBatchUpload={handleUploadDataset}
                    onInspectNode={handleInspectNode}
                    onLookupConnector={handleLookupConnector}
                    googleAccessToken={googleAccessToken}
                    googleEmail={googleEmail}
                    onConnectGoogle={handleGoogleLogin}
                    onGoogleTokenExpired={handleGoogleTokenExpired}
                    onNotify={showToast}
                  />
                )}
                {activeView === 'compliance' && (
                  <ComplianceView
                    project={activeProject}
                    user={user}
                    onFetchAuditLogs={handleFetchAuditLogs}
                    onExportGdprData={handleExportGdprData}
                    onEraseAccount={handleEraseAccount}
                    onNotify={showToast}
                  />
                )}
                {activeView === 'marketplace' && (
                  <MarketplaceView
                    project={activeProject}
                    plugins={allPlugins}
                    enabledIds={enabledPluginIds}
                    allowCommunityPlugins={allowCommunityPlugins}
                    onTogglePlugin={handleTogglePlugin}
                    onAddCustomPlugin={handleAddCustomPlugin}
                    onRemoveCustomPlugin={handleRemoveCustomPlugin}
                    onOpenVisuals={() => setActiveView('visuals')}
                  />
                )}
                {activeView === 'ledger' && (
                  <NegativeLedgerView
                    project={activeProject}
                    onArchiveNegativeResult={handleArchiveNegativeResult}
                    onAcknowledgeAlert={handleAcknowledgeAlert}
                    onLockBaseline={handleLockBaseline}
                    onInspectNode={handleInspectNode}
                  />
                )}
                {activeView === 'integrations' && (
                  <IntegrationsView
                    project={activeProject}
                    user={user}
                    syncState={syncState}
                    onOpenInvite={() => setInviteOpen(true)}
                    onListApiKeys={handleListApiKeys}
                    onCreateApiKey={handleCreateApiKey}
                    onRevokeApiKey={handleRevokeApiKey}
                  />
                )}
              </Suspense>
            </>
          ) : (
            <div className="h-full flex items-center justify-center p-8">
              <div className="max-w-sm text-center space-y-3 border border-[var(--border-hairline)] p-8 rounded-md bg-[var(--bg-elevated)]">
                <h2 className="font-serif text-[22px] text-[var(--ink-primary)]">No studies archived</h2>
                <p className="text-[13px] text-[var(--ink-muted)]">
                  Start with a ready-to-use template or initialize a blank research study.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setTemplatesOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-md cursor-pointer instrument-ease"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Browse Templates
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewProjectOpen(true)}
                    className="px-4 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease"
                  >
                    Create Blank Study
                  </button>
                </div>
              </div>
            </div>
          )}
          </div>
        </main>

        {/* Contextual Right Inspector (360px, only opens on selection) */}
        {activeProject && selectedTarget && (
          <RightInspector
            target={selectedTarget}
            project={activeProject}
            onClose={() => setSelectedTarget(null)}
            onSelectTarget={setSelectedTarget}
            onTraceLineage={handleTraceLineage}
          />
        )}
      </div>

      {/* Minimalist Bottom-Right Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={`fixed bottom-4 z-50 px-3.5 py-2 bg-[var(--bg-elevated)] text-[var(--ink-primary)] text-[12px] font-medium border border-[var(--border-strong)] rounded-md max-w-[90vw] pointer-events-none ${
            copilotOpen ? 'right-4 xl:right-[436px]' : 'right-4'
          }`}
        >
          {toast}
        </div>
      )}

      {/* Command Palette (⌘K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        projects={projects}
        activeProject={activeProject}
        theme={theme}
        onNavigate={(view) => {
          if (view === 'graph') setGraphFilterBroken(false);
          setActiveView(view);
        }}
        onSelectProject={(id) => {
          setActiveProjectId(id);
          setSelectedTarget(null);
          setGraphFocusNodeId(null);
        }}
        onInspectNode={handleInspectNode}
        onInspectGene={handleInspectGene}
        onRunPipeline={() => handleRunPipeline({ lfcThreshold: 1.0, padjThreshold: 0.05 })}
        onToggleTheme={toggleTheme}
        onOpenCopilot={() => {
          setCopilotSeed(undefined);
          setCopilotOpen(true);
        }}
        onExportReport={() => setReportOpen(true)}
        onOpenTemplates={() => setTemplatesOpen(true)}
      />

      {/* Drawers & Modals */}
      {activeProject && (
        <>
          <CopilotDrawer
            open={copilotOpen}
            onClose={() => setCopilotOpen(false)}
            project={activeProject}
            onSendPrompt={handleSendCopilot}
            onInspectNode={handleInspectNode}
            busy={busy}
            draftSeed={copilotSeed}
          />
          <ReportModal
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            project={activeProject}
            onCreateShareSnapshot={handleCreateShareSnapshot}
            onListShareSnapshots={handleListShareSnapshots}
            onRevokeShareSnapshot={handleRevokeShareSnapshot}
          />
          <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onUpload={handleUploadDataset} />
          <InviteModal
            open={inviteOpen}
            onClose={() => setInviteOpen(false)}
            project={activeProject}
            onInvite={handleInvite}
          />
        </>
      )}
      <RealDataOnboardingModal
        open={realOnboardingOpen}
        onClose={() => setRealOnboardingOpen(false)}
        apiFetch={rawAuthFetch}
        onProjectCreated={(created) => {
          setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          setActiveProjectId(created.id);
          setSelectedTarget(null);
          showToast(`Created real project ${created.shortCode}`);
        }}
        onOpenVisuals={() => setActiveView('visuals')}
        onOpenExport={() => setReportOpen(true)}
      />
      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreate={handleCreateProject}
      />
      <OnboardingModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onCreateFromTemplate={handleCreateFromTemplate}
      />
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        user={user}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onSwitchDemo={handleSwitchDemo}
        onGoogleLogin={handleGoogleLogin}
        onGoogleSignOut={handleGoogleSignOut}
        googleEmail={googleEmail}
      />
    </div>
  );
}
