import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BarChart3,
  BookOpen,
  Database,
  FileDown,
  GitBranch,
  KeyRound,
  MessageSquare,
  Moon,
  Play,
  Puzzle,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Workflow,
} from 'lucide-react';
import type { ResearchProject } from '../lib/types';

export type WorkspaceView =
  | 'manuscript'
  | 'graph'
  | 'pipelines'
  | 'notebook'
  | 'visuals'
  | 'datasets'
  | 'compliance'
  | 'marketplace'
  | 'ledger'
  | 'integrations';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  projects: ResearchProject[];
  activeProject: ResearchProject | null;
  theme: 'vellum' | 'graphite';
  onNavigate: (view: WorkspaceView) => void;
  onSelectProject: (id: string) => void;
  onInspectNode: (nodeId: string) => void;
  onInspectGene: (gene: string) => void;
  onRunPipeline: () => void;
  onToggleTheme: () => void;
  onOpenCopilot: () => void;
  onExportReport: () => void;
  onOpenTemplates?: () => void;
}

export function CommandPalette({
  open,
  onClose,
  projects,
  activeProject,
  theme,
  onNavigate,
  onSelectProject,
  onInspectNode,
  onInspectGene,
  onRunPipeline,
  onToggleTheme,
  onOpenCopilot,
  onExportReport,
  onOpenTemplates,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const out: CommandItem[] = [
      {
        id: 'act-run',
        group: 'Actions',
        label: 'Run Pipeline',
        meta: 'Execute active DAG',
        icon: <Play className="w-3.5 h-3.5" />,
        run: onRunPipeline,
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: theme === 'vellum' ? 'Switch to Graphite Theme (Dark)' : 'Switch to Vellum Theme (Light)',
        meta: 'Appearance',
        icon: theme === 'vellum' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />,
        run: onToggleTheme,
      },
      {
        id: 'act-copilot',
        group: 'Actions',
        label: 'Open Co-Pilot',
        meta: '⌘/',
        icon: <MessageSquare className="w-3.5 h-3.5" />,
        run: onOpenCopilot,
      },
      {
        id: 'act-export',
        group: 'Actions',
        label: 'Export RO-Crate / Report',
        meta: 'Bundle',
        icon: <FileDown className="w-3.5 h-3.5" />,
        run: onExportReport,
      },
      {
        id: 'nav-manuscript',
        group: 'Views',
        label: 'Living Manuscript',
        meta: 'G M',
        icon: <BookOpen className="w-3.5 h-3.5" />,
        run: () => onNavigate('manuscript'),
      },
      {
        id: 'nav-graph',
        group: 'Views',
        label: 'Evidence Graph',
        meta: 'G E',
        icon: <GitBranch className="w-3.5 h-3.5" />,
        run: () => onNavigate('graph'),
      },
      {
        id: 'nav-pipelines',
        group: 'Views',
        label: 'Pipelines',
        meta: 'YAML & nf-core',
        icon: <Workflow className="w-3.5 h-3.5" />,
        run: () => onNavigate('pipelines'),
      },
      {
        id: 'nav-notebook',
        group: 'Views',
        label: 'Notebook',
        meta: 'Pyodide WASM',
        icon: <Terminal className="w-3.5 h-3.5" />,
        run: () => onNavigate('notebook'),
      },
      {
        id: 'nav-visuals',
        group: 'Views',
        label: 'Visuals',
        meta: 'Figures 1–3',
        icon: <BarChart3 className="w-3.5 h-3.5" />,
        run: () => onNavigate('visuals'),
      },
      {
        id: 'nav-datasets',
        group: 'Views',
        label: 'Datasets',
        meta: 'SHA-256 manifest',
        icon: <Database className="w-3.5 h-3.5" />,
        run: () => onNavigate('datasets'),
      },
      ...(onOpenTemplates
        ? [
            {
              id: 'act-templates',
              group: 'Actions',
              label: 'Browse Study Templates',
              meta: 'Zero-config',
              icon: <Sparkles className="w-3.5 h-3.5" />,
              run: onOpenTemplates,
            },
          ]
        : []),
      {
        id: 'nav-compliance',
        group: 'Views',
        label: 'Compliance & Security',
        meta: 'G C',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        run: () => onNavigate('compliance'),
      },
      {
        id: 'nav-marketplace',
        group: 'Views',
        label: 'Plugin Marketplace',
        meta: 'G P',
        icon: <Puzzle className="w-3.5 h-3.5" />,
        run: () => onNavigate('marketplace'),
      },
      {
        id: 'nav-ledger',
        group: 'Views',
        label: 'Negative Ledger',
        meta: 'Archived dead ends',
        icon: <Archive className="w-3.5 h-3.5" />,
        run: () => onNavigate('ledger'),
      },
      {
        id: 'nav-integrations',
        group: 'Views',
        label: 'API & Sharing',
        meta: 'OpenAPI & keys',
        icon: <KeyRound className="w-3.5 h-3.5" />,
        run: () => onNavigate('integrations'),
      },
    ];

    for (const p of projects) {
      out.push({
        id: `prj-${p.id}`,
        group: 'Projects',
        label: `${p.shortCode} · ${p.title}`,
        meta: p.id,
        icon: <BookOpen className="w-3.5 h-3.5" />,
        run: () => onSelectProject(p.id),
      });
    }

    if (activeProject) {
      for (const ds of activeProject.datasets) {
        out.push({
          id: `ds-${ds.id}`,
          group: 'Datasets',
          label: `${ds.id} · ${ds.name}`,
          meta: ds.format.toUpperCase(),
          icon: <Database className="w-3.5 h-3.5" />,
          run: () => onInspectNode(ds.id),
        });
      }
      for (const clm of activeProject.nodes.filter((n) => n.type === 'claim')) {
        out.push({
          id: `clm-${clm.id}`,
          group: 'Claims',
          label: `${clm.id} · ${clm.label}`,
          meta: clm.epistemic?.status ?? 'VALID',
          icon: <GitBranch className="w-3.5 h-3.5" />,
          run: () => onInspectNode(clm.id),
        });
      }
      for (const g of activeProject.degResults.slice(0, 24)) {
        out.push({
          id: `gene-${g.gene}`,
          group: 'Genes',
          label: `${g.gene} — ${g.pathway}`,
          meta: `${g.log2FoldChange >= 0 ? '+' : ''}${g.log2FoldChange.toFixed(2)}`,
          icon: <BarChart3 className="w-3.5 h-3.5" />,
          run: () => onInspectGene(g.gene),
        });
      }
    }

    return out;
  }, [
    activeProject,
    onExportReport,
    onInspectGene,
    onInspectNode,
    onNavigate,
    onOpenCopilot,
    onOpenTemplates,
    onRunPipeline,
    onSelectProject,
    onToggleTheme,
    projects,
    theme,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q) ||
          (it.meta ?? '').toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].run();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/35 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-[580px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[4px] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-hairline)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to view, project, dataset, gene, claim, or action…"
            className="flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          <kbd className="font-mono text-[12px] text-[var(--ink-muted)] px-1.5 py-0.5 border border-[var(--border-hairline)] rounded-[2px]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
              No matching commands or entities for “{query}”.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className={`w-full px-4 py-2 flex items-center justify-between gap-3 text-left text-[13px] cursor-pointer instrument-ease ${
                    selected
                      ? 'bg-[var(--bg-hover)] text-[var(--ink-primary)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[var(--ink-muted)] shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </div>
                  <span className="flex items-center gap-2 shrink-0 font-mono text-[12px] text-[var(--ink-muted)]">
                    <span>{item.group}</span>
                    {item.meta && (
                      <span className="px-1.5 py-0.5 border border-[var(--border-hairline)] rounded-[2px]">
                        {item.meta}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
          <span>↑↓ navigate · ↵ select · Esc close</span>
          <span
            data-testid="build-provenance"
            title={`Commit ${import.meta.env.VITE_GIT_SHA ?? 'unknown'} built at ${import.meta.env.VITE_BUILD_TIME ?? 'dev'}`}
          >
            build {import.meta.env.VITE_GIT_SHA ?? 'unknown'} ·{' '}
            {(import.meta.env.VITE_BUILD_TIME ?? '').slice(0, 16).replace('T', ' ')}
          </span>
        </div>
      </div>
    </div>
  );
}
