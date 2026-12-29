import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Sun,
  Terminal,
  UserPlus,
  Workflow,
} from 'lucide-react';
import { CommandPalette, type WorkspaceView } from './components/CommandPalette';
import { CopilotDrawer } from './components/CopilotDrawer';
import { DatasetsView } from './components/DatasetsView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { ManuscriptView } from './components/ManuscriptView';
import { NegativeLedgerView } from './components/NegativeLedgerView';
import { NotebookView } from './components/NotebookView';
import { PipelineView } from './components/PipelineView';
import {
  AuthModal,
  InviteModal,
  NewProjectModal,
  ReportModal,
  UploadModal,
} from './components/ReportAndAuthModals';
import { RightInspector, type InspectorTarget } from './components/RightInspector';
import { VisualsView } from './components/VisualsView';
import { selectProjectStats } from './lib/selectors';
import type {
  AuthUser,
  BioConnectorResponse,
  BioConnectorSource,
  ClaimAssertion,
  CopilotMode,
  GraphQueryResult,
  NegativeResultEntry,
  ResearchProject,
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

const PRIMARY_NAV: Array<{ id: WorkspaceView; label: string; icon: typeof BookOpen; shortcut?: string }> = [
  { id: 'manuscript', label: 'Manuscript', icon: BookOpen, shortcut: 'G M' },
  { id: 'graph', label: 'Evidence Graph', icon: GitBranch, shortcut: 'G E' },
  { id: 'pipelines', label: 'Pipelines', icon: Workflow },
  { id: 'notebook', label: 'Notebook', icon: Terminal },
  { id: 'visuals', label: 'Visuals', icon: BarChart3 },
  { id: 'datasets', label: 'Datasets', icon: Database },
];

const SECONDARY_NAV: Array<{ id: WorkspaceView; label: string; icon: typeof Archive }> = [
  { id: 'ledger', label: 'Negative Ledger', icon: Archive },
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
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [activeView, setActiveView] = useState<WorkspaceView>('manuscript');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [toast, setToast] = useState<string | null>(null);

  const [selectedTarget, setSelectedTarget] = useState<InspectorTarget>(null);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState<string | null>(null);
  const [graphFilterBroken, setGraphFilterBroken] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotSeed, setCopilotSeed] = useState<string | undefined>(undefined);
  const [reportOpen, setReportOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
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

  useEffect(() => {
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
        console.error('Failed to bootstrap Bio-Research OS:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    bootstrap();
    return () => {
      mounted = false;
    };
  }, [loadWorkspace]);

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

      // G -> E (Evidence Graph) / G -> M (Manuscript)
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
    const data = await authFetch(`/api/projects/${activeProject.id}/negative-results`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
    showToast(`Archived negative result [${data.entry.id}]`);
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
          <div className="hidden md:block w-[220px] border-r border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 space-y-3">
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
      {/* 40px Top Instrument Bar */}
      <header className="h-10 shrink-0 z-30 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] px-3 flex items-center justify-between gap-3">
        {/* Left: Monogram + Breadcrumb Project Switcher */}
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-[44%]">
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
                          setInviteOpen(true);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] cursor-pointer instrument-ease"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Invite Collaborator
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
            <span className="text-[var(--status-valid)]">{stats.validClaims} Valid</span>
            <span className="text-[var(--ink-muted)]" aria-hidden="true">·</span>
            <span className={stats.staleClaims > 0 ? 'text-[var(--status-stale)]' : 'text-[var(--ink-muted)]'}>
              {stats.staleClaims} Drifted
            </span>
            <span className="text-[var(--ink-muted)]" aria-hidden="true">·</span>
            <span className={stats.invalidatedClaims > 0 ? 'text-[var(--status-invalid)]' : 'text-[var(--ink-muted)]'}>
              {stats.invalidatedClaims} Broken
            </span>
          </button>
        )}

        {/* Right: ⌘K, Theme Toggle, Run, Export, Avatar Dot */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
            title="Command Palette (⌘K)"
            className="inline-flex items-center gap-1.5 px-2 py-1 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] cursor-pointer instrument-ease"
          >
            <Search className="w-3 h-3" />
            <span className="hidden sm:inline font-mono">⌘K</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'vellum' ? 'Graphite dark' : 'Vellum light'} theme`}
            title={`Theme: ${theme === 'vellum' ? 'Vellum' : 'Graphite'} (click to switch)`}
            className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] cursor-pointer instrument-ease"
          >
            {theme === 'vellum' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={!activeProject || busy}
            onClick={() => handleRunPipeline({ lfcThreshold: 1.0, padjThreshold: 0.05 })}
            title="Execute default pipeline run"
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] disabled:opacity-40 rounded-[2px] cursor-pointer instrument-ease whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            Run
          </button>

          <button
            type="button"
            disabled={!activeProject}
            onClick={() => setReportOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer instrument-ease whitespace-nowrap"
          >
            <FileDown className="w-3 h-3" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            aria-label={`Account: ${user?.name ?? 'Sign In'}`}
            title={user ? `${user.name} (${user.role})` : 'Sign In'}
            className="w-6 h-6 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-mono text-[11px] font-medium inline-flex items-center justify-center hover:border-[var(--accent-focus)] cursor-pointer instrument-ease shrink-0"
          >
            {initials}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Strip */}
      <nav
        aria-label="Mobile workspace navigation"
        className="md:hidden shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] px-3 py-1.5 flex items-center gap-1 overflow-x-auto"
      >
        {[...PRIMARY_NAV, ...SECONDARY_NAV].map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setGraphFilterBroken(false);
                setActiveView(item.id);
              }}
              className={`px-2.5 py-1 text-[12px] font-medium rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer instrument-ease ${
                active
                  ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* 3-Surface Body: Left Spine Rail + Main Canvas + Contextual Right Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Spine Rail (220px expanded / 48px icon mode) */}
        <aside
          aria-label="Primary workspace navigation"
          style={{ width: railCollapsed ? 48 : 220 }}
          className="hidden md:flex shrink-0 flex-col bg-[var(--bg-panel)] border-r border-[var(--border-hairline)] select-none instrument-panel-ease"
        >
          <div className="flex-1 py-2 overflow-y-auto flex flex-col">
            <div className="space-y-0.5">
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={railCollapsed ? item.label : undefined}
                    onClick={() => {
                      if (item.id === 'graph') setGraphFilterBroken(false);
                      setActiveView(item.id);
                    }}
                    className={`relative w-full h-8 flex items-center gap-2.5 text-[13px] cursor-pointer instrument-ease ${
                      railCollapsed ? 'justify-center px-0' : 'px-3.5'
                    } ${
                      active
                        ? 'text-[var(--ink-primary)] font-medium bg-[var(--bg-hover)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]/60'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1 bottom-1 w-[2px] bg-[var(--ink-primary)]"
                      />
                    )}
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    {!railCollapsed && (
                      <>
                        <span className="truncate flex-1 text-left">{item.label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0">
                            {item.shortcut}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="my-2.5 mx-3 border-t border-[var(--border-hairline)]" />

            <div className="space-y-0.5">
              {SECONDARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={railCollapsed ? item.label : undefined}
                    onClick={() => setActiveView(item.id)}
                    className={`relative w-full h-8 flex items-center gap-2.5 text-[13px] cursor-pointer instrument-ease ${
                      railCollapsed ? 'justify-center px-0' : 'px-3.5'
                    } ${
                      active
                        ? 'text-[var(--ink-primary)] font-medium bg-[var(--bg-hover)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]/60'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1 bottom-1 w-[2px] bg-[var(--ink-primary)]"
                      />
                    )}
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    {!railCollapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Pinned: Sync dot + Co-Pilot + Collapse Toggle */}
          <div className="border-t border-[var(--border-hairline)] py-2 space-y-1">
            <button
              type="button"
              onClick={() => setCopilotOpen((v) => !v)}
              title="Toggle Co-Pilot (⌘/)"
              className={`w-full h-8 flex items-center gap-2.5 text-[13px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer instrument-ease ${
                railCollapsed ? 'justify-center px-0' : 'px-3.5'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              {!railCollapsed && (
                <>
                  <span className="flex-1 text-left">Co-Pilot</span>
                  <span className="font-mono text-[11px] text-[var(--ink-muted)]">⌘/</span>
                </>
              )}
            </button>

            <div
              className={`h-7 flex items-center text-[12px] text-[var(--ink-muted)] ${
                railCollapsed ? 'justify-center px-0' : 'justify-between px-3.5'
              }`}
            >
              <div className="inline-flex items-center gap-2" title={`Sync: ${syncState}`}>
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
                  className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded-[2px] cursor-pointer instrument-ease"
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
        <main className="flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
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
                  busy={busy}
                />
              )}
              {activeView === 'notebook' && (
                <NotebookView
                  project={activeProject}
                  onIngestClientRun={handleIngestClientRun}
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
                />
              )}
              {activeView === 'datasets' && (
                <DatasetsView
                  project={activeProject}
                  onUploadClick={() => setUploadOpen(true)}
                  onInspectNode={handleInspectNode}
                  onLookupConnector={handleLookupConnector}
                />
              )}
              {activeView === 'ledger' && (
                <NegativeLedgerView
                  project={activeProject}
                  onArchiveNegativeResult={handleArchiveNegativeResult}
                  onInspectNode={handleInspectNode}
                />
              )}
            </>
          ) : (
            <div className="h-full flex items-center justify-center p-8">
              <div className="max-w-sm text-center space-y-3 border border-[var(--border-hairline)] p-8 rounded-[2px] bg-[var(--bg-elevated)]">
                <h2 className="font-serif text-[22px] text-[var(--ink-primary)]">No studies archived</h2>
                <p className="text-[13px] text-[var(--ink-muted)]">
                  Initialize a research study to begin provenance tracking.
                </p>
                <button
                  type="button"
                  onClick={() => setNewProjectOpen(true)}
                  className="mt-2 px-4 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] cursor-pointer instrument-ease"
                >
                  Create First Study
                </button>
              </div>
            </div>
          )}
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
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 bg-[var(--bg-elevated)] text-[var(--ink-primary)] text-[12px] font-medium border border-[var(--border-strong)] rounded-[4px] max-w-[90vw]"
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
          <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} project={activeProject} />
          <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onUpload={handleUploadDataset} />
          <InviteModal
            open={inviteOpen}
            onClose={() => setInviteOpen(false)}
            project={activeProject}
            onInvite={handleInvite}
          />
        </>
      )}
      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreate={handleCreateProject}
      />
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        user={user}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onSwitchDemo={handleSwitchDemo}
      />
    </div>
  );
}
