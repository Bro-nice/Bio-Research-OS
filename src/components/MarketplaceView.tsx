import { useMemo, useState } from 'react';
import { Check, Lock, Plus, Puzzle, ShieldAlert, Trash2 } from 'lucide-react';
import { canEnablePlugin, isCommunityPlugin } from '../lib/phase8';
import type { BioPlugin, PluginCategory } from '../lib/plugins';
import type { ResearchProject } from '../lib/types';

interface MarketplaceViewProps {
  project: ResearchProject;
  plugins: BioPlugin[];
  enabledIds: string[];
  allowCommunityPlugins?: boolean;
  onTogglePlugin: (id: string) => void;
  onAddCustomPlugin: (plugin: BioPlugin) => void;
  onRemoveCustomPlugin: (id: string) => void;
  onOpenVisuals: () => void;
}

const CATEGORIES: Array<{ id: 'all' | PluginCategory; label: string }> = [
  { id: 'all', label: 'All Plugins' },
  { id: 'visualization', label: 'Visualizations' },
  { id: 'statistics', label: 'Statistical Tools' },
  { id: 'connector', label: 'Data Connectors' },
];

export function MarketplaceView({
  plugins,
  enabledIds,
  allowCommunityPlugins = false,
  onTogglePlugin,
  onAddCustomPlugin,
  onRemoveCustomPlugin,
  onOpenVisuals,
}: MarketplaceViewProps) {
  const [category, setCategory] = useState<'all' | PluginCategory>('all');
  const [showBuilder, setShowBuilder] = useState(false);
  const [name, setName] = useState('');
  const [geneA, setGeneA] = useState('EGFR');
  const [geneB, setGeneB] = useState('DUSP6');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const filtered = useMemo(
    () => (category === 'all' ? plugins : plugins.filter((p) => p.category === category)),
    [category, plugins]
  );

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3) {
      setError('Enter a plugin name of at least 3 characters.');
      return;
    }
    setError('');
    const plugin: BioPlugin = {
      id: `plg-custom-${Date.now().toString(36)}`,
      name: name.trim().slice(0, 60),
      author: 'Custom Lab Module',
      version: '1.0.0',
      category: 'statistics',
      description:
        description.trim() ||
        `Custom declarative gene-ratio widget tracking ${geneA.toUpperCase()} / ${geneB.toUpperCase()}.`,
      verified: false,
      custom: true,
      widgetType: 'gene_ratio',
      config: {
        geneA: geneA.trim().toUpperCase() || 'EGFR',
        geneB: geneB.trim().toUpperCase() || 'DUSP6',
      },
    };
    onAddCustomPlugin(plugin);
    setName('');
    setDescription('');
    setShowBuilder(false);
  };

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-8 bg-[var(--bg-canvas)]">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
            Plugin Marketplace
          </h1>
          <p className="text-[13px] text-[var(--ink-muted)] max-w-2xl">
            Enable declarative visualization widgets, statistical checks, and data connectors. Active plugins appear directly in your Visuals workspace without executing untrusted scripts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenVisuals}
            className="px-3 py-1.5 text-[12.5px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-md cursor-pointer"
          >
            View Active in Visuals ({enabledIds.length})
          </button>
          <button
            type="button"
            disabled={!allowCommunityPlugins}
            onClick={() => setShowBuilder((v) => !v)}
            title={
              allowCommunityPlugins
                ? 'Publish a custom widget'
                : 'Disabled while ALLOW_COMMUNITY_PLUGINS=false'
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {allowCommunityPlugins ? <Plus className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Publish Custom Widget
          </button>
        </div>
      </header>

      {!allowCommunityPlugins && (
        <div
          className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200"
          data-testid="community-plugins-frozen-banner"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <span className="font-semibold">Community plugin execution is frozen (ALLOW_COMMUNITY_PLUGINS=false).</span>{' '}
            Curated <span className="font-mono">Verified</span> built-in plugins remain active; unverified third-party and custom plugins are blocked to prevent supply-chain risk (OWASP A03 / LLM03).
          </div>
        </div>
      )}

      {allowCommunityPlugins && showBuilder && (
        <form
          onSubmit={handlePublish}
          className="border border-[var(--border-strong)] bg-[var(--bg-panel)] rounded-md p-5 space-y-4"
        >
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
            Register Custom Declarative Gene-Ratio Plugin
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
              <span>Plugin Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., MAPK Feedback Ratio"
                className="px-3 py-1.5 text-[13px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
              <span>Numerator Gene</span>
              <input
                type="text"
                value={geneA}
                onChange={(e) => setGeneA(e.target.value)}
                className="px-3 py-1.5 font-mono text-[13px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
              <span>Denominator Gene</span>
              <input
                type="text"
                value={geneB}
                onChange={(e) => setGeneB(e.target.value)}
                className="px-3 py-1.5 font-mono text-[13px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Description (optional)</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain the biological ratio or QC metric tracked by this widget"
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
            />
          </label>
          {error && (
            <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="px-3 py-1.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 text-[12.5px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md cursor-pointer"
            >
              Register &amp; Enable
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] pb-3">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md cursor-pointer instrument-ease ${
              category === cat.id
                ? 'bg-[var(--bg-hover)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((plugin) => {
          const enabled = enabledIds.includes(plugin.id);
          return (
            <article
              key={plugin.id}
              className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-[var(--ink-muted)] text-[11.5px] font-mono">
                    <Puzzle className="w-3.5 h-3.5" />
                    <span>{plugin.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>v{plugin.version}</span>
                  </div>
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: plugin.verified ? 'var(--status-valid)' : 'var(--ink-muted)' }}
                  >
                    {plugin.verified ? '● Verified' : 'Community'}
                  </span>
                </div>
                <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</h3>
                <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
                  {plugin.description}
                </p>
                <div className="text-[11.5px] text-[var(--ink-muted)]">By {plugin.author}</div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)]">
                {(() => {
                  const guard = canEnablePlugin(plugin, allowCommunityPlugins);
                  const blocked = !enabled && !guard.allowed;
                  return (
                    <button
                      type="button"
                      disabled={blocked}
                      title={blocked ? guard.reason : undefined}
                      onClick={() => onTogglePlugin(plugin.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md border instrument-ease ${
                        blocked
                          ? 'border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--ink-muted)] opacity-60 cursor-not-allowed'
                          : enabled
                            ? 'border-[var(--status-valid)] text-[var(--status-valid)] bg-[var(--status-valid-bg)] cursor-pointer'
                            : 'border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer'
                      }`}
                    >
                      {blocked && <Lock className="w-3.5 h-3.5" />}
                      {!blocked && enabled && <Check className="w-3.5 h-3.5" />}
                      {blocked
                        ? isCommunityPlugin(plugin)
                          ? 'Frozen (Flag Off)'
                          : 'Unavailable'
                        : enabled
                          ? 'Enabled'
                          : 'Install & Enable'}
                    </button>
                  );
                })()}
                {plugin.custom && (
                  <button
                    type="button"
                    onClick={() => onRemoveCustomPlugin(plugin.id)}
                    aria-label={`Remove ${plugin.name}`}
                    className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--status-invalid)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
