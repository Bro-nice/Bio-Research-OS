import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileDown,
  FolderPlus,
  MessageSquare,
  UserCheck,
} from 'lucide-react';
import { CopilotDrawer } from './components/CopilotDrawer';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { NotebookView } from './components/NotebookView';
import { OverviewView } from './components/OverviewView';
import { PipelineView } from './components/PipelineView';
import { ProvenanceModal } from './components/ProvenanceModal';
import {
  AuthModal,
  InviteModal,
  NewProjectModal,
  ReportModal,
  UploadModal,
} from './components/ReportAndAuthModals';
import { VisualsView } from './components/VisualsView';
import type { AuthUser, ClaimAssertion, GraphQueryResult, ResearchProject } from './lib/types';

type TabId = 'overview' | 'pipelines' | 'graph' | 'notebook' | 'visuals';

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'pipelines', label: 'Pipelines' },
  { id: 'graph', label: 'Graph' },
  { id: 'notebook', label: 'Notebook' },
  { id: 'visuals', label: 'Visuals' },
];

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [toast, setToast] = useState<string | null>(null);

  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotSeed, setCopilotSeed] = useState<string | undefined>(undefined);
  const [inspectNodeId, setInspectNodeId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  const sseAbortRef = useRef<AbortController | null>(null);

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

      // Handle invite query parameter if present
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
          showToast(`Joined shared project ${joined.project.shortCode}`);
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

  // Initialize authenticated researcher session (Bearer token kept in React memory only)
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

  // Real-time Server-Sent Events sync via header-authenticated fetch streaming (no JWT in URL)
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

  const replaceProject = useCallback((updated: ResearchProject) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  const handleRunPipeline = async (params: {
    inputDatasetId?: string;
    lfcThreshold: number;
    padjThreshold: number;
  }) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch(`/api/projects/${activeProject.id}/pipelines/run`, {
        method: 'POST',
        body: JSON.stringify(params),
      });
      replaceProject(data.project);
      showToast(`Pipeline run ${data.run.id} completed and committed to graph.`);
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
    kind: 'failed_qc' | 'null_hypothesis' | 'rejected_branch';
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

  const handleSendCopilot = async (prompt: string) => {
    if (!activeProject) return;
    setBusy(true);
    try {
      const data = await authFetch('/api/copilot/chat', {
        method: 'POST',
        body: JSON.stringify({ projectId: activeProject.id, prompt }),
      });
      replaceProject(data.project);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDataset = async (payload: { name: string; description: string; content: string }) => {
    if (!activeProject) return;
    const data = await authFetch(`/api/projects/${activeProject.id}/files`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceProject(data.project);
    showToast(`Registered dataset ${data.dataset.id} (${data.dataset.name})`);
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
    setActiveTab('overview');
    showToast(`Created project ${data.project.id}`);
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600 font-mono">Loading Bio-Research OS workspace…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className="text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Bio-Research OS
        </button>

        <nav
          aria-label="Primary workspace navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-[#1D4ED8] text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setReportOpen(true)}
          disabled={!activeProject}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileDown className="w-3.5 h-3.5" />
          Export Report
        </button>
      </header>

      {/* Mobile Navigation Strip */}
      <nav
        aria-label="Mobile workspace navigation"
        className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto"
      >
        {NAV_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id ? 'bg-[#1D4ED8] text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Workspace Control Bar (outside strict header contract) */}
      {activeProject && (
        <div className="bg-slate-50 border-b border-slate-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <span className="font-medium text-slate-700">Project:</span>
              <select
                aria-label="Switch active project"
                value={activeProject.id}
                title={`${activeProject.shortCode} · ${activeProject.title}`}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-900 max-w-[340px] truncate"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id} title={p.title}>
                    {p.shortCode} · {p.title}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => setNewProjectOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Project
            </button>
            <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
              |
            </span>
            <span className="text-xs text-slate-500 hidden sm:inline">
              Sync: <span className="font-mono text-slate-700">{syncState}</span>
            </span>
            {activeProject.isDemoFixture && (
              <span className="font-mono text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-900 rounded">
                SYNTHETIC DEMO FIXTURE
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCopilotOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#1D4ED8]" />
              AI Co-Pilot
            </button>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">{user?.name ?? 'Sign In'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeProject ? (
          <>
            {activeTab === 'overview' && (
              <OverviewView
                project={activeProject}
                onUploadClick={() => setUploadOpen(true)}
                onInviteClick={() => setInviteOpen(true)}
                onNavigate={setActiveTab}
                onInspectNode={setInspectNodeId}
                onOpenCopilot={(seed) => {
                  setCopilotSeed(seed);
                  setCopilotOpen(true);
                }}
              />
            )}
            {activeTab === 'pipelines' && (
              <PipelineView
                project={activeProject}
                onRunPipeline={handleRunPipeline}
                onSaveYaml={handleSaveYaml}
                onIngestClientRun={handleIngestClientRun}
                onInspectNode={setInspectNodeId}
                busy={busy}
              />
            )}
            {activeTab === 'graph' && (
              <KnowledgeGraphView
                project={activeProject}
                onInspectNode={setInspectNodeId}
                onRunQuery={handleRunGraphQuery}
                onAddNode={handleAddGraphNode}
                onArchiveNegativeResult={handleArchiveNegativeResult}
                onAttemptDelete={handleAttemptDeleteNode}
              />
            )}
            {activeTab === 'notebook' && (
              <NotebookView
                project={activeProject}
                onIngestClientRun={handleIngestClientRun}
                onInspectNode={setInspectNodeId}
                onNavigateVisuals={() => setActiveTab('visuals')}
                busy={busy}
              />
            )}
            {activeTab === 'visuals' && (
              <VisualsView
                project={activeProject}
                onInspectNode={setInspectNodeId}
                onMultiverseUpdate={handleMultiverseUpdate}
                busy={busy}
              />
            )}
          </>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
            <p className="text-sm text-slate-700 font-medium">No research projects found.</p>
            <button
              type="button"
              onClick={() => setNewProjectOpen(true)}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md cursor-pointer"
            >
              Create First Project
            </button>
          </div>
        )}
      </main>

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 bg-[#0F172A] text-white text-xs font-medium rounded-md shadow-lg"
        >
          {toast}
        </div>
      )}

      {/* Drawers & Modals */}
      {activeProject && (
        <>
          <CopilotDrawer
            open={copilotOpen}
            onClose={() => setCopilotOpen(false)}
            project={activeProject}
            onSendPrompt={handleSendCopilot}
            onInspectNode={setInspectNodeId}
            busy={busy}
            draftSeed={copilotSeed}
          />
          <ProvenanceModal
            nodeId={inspectNodeId}
            project={activeProject}
            onClose={() => setInspectNodeId(null)}
            onSelectNode={setInspectNodeId}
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
