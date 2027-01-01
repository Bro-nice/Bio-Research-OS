import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  Columns,
  Loader2,
  Plus,
  Redo2,
  RefreshCw,
  Table2,
  Undo2,
} from 'lucide-react';
import { classifyTableCellValue, detectTableDelimiter } from '../lib/phase8';
import type { NotebookCell, NotebookDataTable } from '../lib/types';

interface DataEntryTableCellProps {
  cell: NotebookCell;
  onSync: (payload: {
    cellId: string;
    title: string;
    tableData: { name: string; columns: string[]; rows: string[][]; description?: string };
  }) => Promise<void>;
}

const CELL_TONE: Record<ReturnType<typeof classifyTableCellValue>, string> = {
  integer: 'text-emerald-800 dark:text-emerald-300 bg-emerald-500/8',
  float: 'text-sky-800 dark:text-sky-300 bg-sky-500/8',
  missing: 'text-amber-800 dark:text-amber-300 bg-amber-500/18 italic',
  negative: 'text-red-800 dark:text-red-300 bg-red-500/15 font-semibold',
  text: 'text-[var(--ink-primary)] bg-transparent',
};

export function DataEntryTableCell({ cell, onSync }: DataEntryTableCellProps) {
  const initialTable: NotebookDataTable = cell.tableData ?? {
    name: 'sample_sheet',
    columns: ['sample', 'condition', 'count'],
    rows: [
      ['ctrl_1', 'control', '120'],
      ['trt_1', 'treated', '412'],
    ],
    updatedAt: cell.lastRunAt ?? new Date().toISOString(),
  };

  const [title, setTitle] = useState(cell.title);
  const [tableName, setTableName] = useState(initialTable.name);
  const [columns, setColumns] = useState<string[]>(initialTable.columns);
  const [rows, setRows] = useState<string[][]>(initialTable.rows);
  const [past, setPast] = useState<Array<{ columns: string[]; rows: string[][] }>>([]);
  const [future, setFuture] = useState<Array<{ columns: string[]; rows: string[][] }>>([]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [dirty, setDirty] = useState(false);

  const pushSnapshot = (nextCols: string[], nextRows: string[][]) => {
    setPast((prev) => [...prev.slice(-24), { columns, rows }]);
    setFuture([]);
    setColumns(nextCols);
    setRows(nextRows);
    setDirty(true);
  };

  const handleUndo = () => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [{ columns, rows }, ...f.slice(0, 24)]);
    setColumns(previous.columns);
    setRows(previous.rows);
    setDirty(true);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-24), { columns, rows }]);
    setColumns(next.columns);
    setRows(next.rows);
    setDirty(true);
  };

  const handleEditCell = (rIdx: number, cIdx: number, value: string) => {
    const nextRows = rows.map((row, ri) =>
      ri === rIdx ? row.map((v, ci) => (ci === cIdx ? value : v)) : row
    );
    pushSnapshot(columns, nextRows);
  };

  const handleAddRow = () => {
    pushSnapshot(columns, [...rows, columns.map(() => '')]);
  };

  const handleAddColumn = () => {
    const nextName = `col_${columns.length + 1}`;
    pushSnapshot([...columns, nextName], rows.map((r) => [...r, '']));
  };

  const handleApplyPaste = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    const delim = detectTableDelimiter(trimmed);
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      setSyncError('Paste at least a header row and one data row (CSV or TSV).');
      return;
    }
    const nextCols = lines[0].split(delim).map((h, i) => h.trim() || `col_${i + 1}`);
    const nextRows = lines.slice(1).map((line) => {
      const vals = line.split(delim).map((v) => v.trim());
      return nextCols.map((_, idx) => vals[idx] ?? '');
    });
    pushSnapshot(nextCols, nextRows);
    setPasteOpen(false);
    setPasteText('');
    setSyncError('');
  };

  const stats = useMemo(() => {
    let missing = 0;
    let negative = 0;
    let floats = 0;
    let ints = 0;
    for (const row of rows) {
      for (const val of row) {
        const k = classifyTableCellValue(val);
        if (k === 'missing') missing += 1;
        else if (k === 'negative') negative += 1;
        else if (k === 'float') floats += 1;
        else if (k === 'integer') ints += 1;
      }
    }
    return { missing, negative, floats, ints };
  }, [rows]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncError('');
    try {
      await onSync({
        cellId: cell.id,
        title: title.trim() || 'Data Entry Table',
        tableData: {
          name: tableName.trim().replace(/[^a-zA-Z0-9_.-]/g, '_') || 'sample_sheet',
          columns,
          rows,
        },
      });
      setDirty(false);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync table.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] overflow-hidden"
      data-testid={`table-entry-cell-${cell.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Table2 className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Data table cell title"
            className="bg-transparent text-xs font-semibold text-[var(--ink-primary)] focus:outline-none border-b border-transparent focus:border-[var(--accent-primary)]"
          />
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">→</span>
          <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--ink-muted)]">
            bio_os.get_table(&quot;
            <input
              type="text"
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              aria-label="Python bridge table name"
              className="w-28 bg-[var(--surface-base)] px-1 py-0.5 font-mono text-[10px] text-[var(--ink-primary)] border border-[var(--border-subtle)] rounded-[2px]"
            />
            &quot;)
          </label>
          {dirty && (
            <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-amber-700 dark:text-amber-300">
              Unsynced edits
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={past.length === 0}
            title="Undo"
            aria-label="Undo table edit"
            className="flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border-subtle)] text-[var(--ink-primary)] hover:bg-[var(--surface-base)] disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            title="Redo"
            aria-label="Redo table edit"
            className="flex h-7 w-7 items-center justify-center rounded-[3px] border border-[var(--border-subtle)] text-[var(--ink-primary)] hover:bg-[var(--surface-base)] disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="flex h-7 items-center gap-1 rounded-[3px] border border-[var(--border-subtle)] px-2 font-mono text-[10px] text-[var(--ink-primary)] hover:bg-[var(--surface-base)]"
          >
            <ClipboardPaste className="h-3 w-3" /> Paste CSV/TSV
          </button>
          <button
            type="button"
            onClick={handleAddRow}
            className="flex h-7 items-center gap-1 rounded-[3px] border border-[var(--border-subtle)] px-2 font-mono text-[10px] text-[var(--ink-primary)] hover:bg-[var(--surface-base)]"
          >
            <Plus className="h-3 w-3" /> Row
          </button>
          <button
            type="button"
            onClick={handleAddColumn}
            className="flex h-7 items-center gap-1 rounded-[3px] border border-[var(--border-subtle)] px-2 font-mono text-[10px] text-[var(--ink-primary)] hover:bg-[var(--surface-base)]"
          >
            <Columns className="h-3 w-3" /> Col
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={handleSync}
            className="flex h-7 items-center gap-1.5 rounded-[3px] bg-[var(--accent-primary)] px-2.5 font-mono text-[10px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            Sync to bio_os &amp; Mark Downstream STALE
          </button>
        </div>
      </div>

      {pasteOpen && (
        <div className="space-y-2 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] p-3">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={4}
            placeholder={'sample,condition,count\nctrl_1,control,120\ntrt_1,treated,412'}
            className="w-full rounded-[3px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2 font-mono text-[11px] text-[var(--ink-primary)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="rounded-[3px] border border-[var(--border-subtle)] px-2.5 py-1 font-mono text-[10px] text-[var(--ink-muted)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyPaste}
              className="rounded-[3px] bg-[var(--accent-primary)] px-2.5 py-1 font-mono text-[10px] text-white"
            >
              Apply Pasted Data
            </button>
          </div>
        </div>
      )}

      {syncError && (
        <div className="flex items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{syncError}</span>
        </div>
      )}

      <div className="overflow-x-auto dark-scrollbar">
        <table className="w-full border-collapse text-left font-mono text-[11px]">
          <caption className="sr-only">Structured data entry table synced to Python bridge</caption>
          <thead>
            <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-base)]">
              <th scope="col" className="w-8 px-2 py-1.5 text-[10px] text-[var(--ink-muted)]">#</th>
              {columns.map((col, cIdx) => (
                <th key={cIdx} scope="col" className="border-l border-[var(--border-subtle)] p-0">
                  <input
                    type="text"
                    value={col}
                    onChange={(e) => {
                      const nextCols = columns.map((c, i) => (i === cIdx ? e.target.value : c));
                      pushSnapshot(nextCols, rows);
                    }}
                    className="w-full min-w-[96px] bg-transparent px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--ink-secondary)] focus:bg-[var(--surface-panel)] focus:outline-none"
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b border-[var(--border-subtle)] last:border-b-0">
                <td className="px-2 py-1 text-[10px] text-[var(--ink-muted)]">{rIdx + 1}</td>
                {columns.map((_, cIdx) => {
                  const val = row[cIdx] ?? '';
                  const kind = classifyTableCellValue(val);
                  return (
                    <td
                      key={cIdx}
                      className={`border-l border-[var(--border-subtle)] p-0 ${CELL_TONE[kind]}`}
                    >
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => handleEditCell(rIdx, cIdx, e.target.value)}
                        title={`Detected type: ${kind}`}
                        className="w-full min-w-[96px] bg-transparent px-2 py-1 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent-primary)]"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-base)] px-3.5 py-1.5 font-mono text-[10px] text-[var(--ink-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-emerald-700 dark:text-emerald-400">int: {stats.ints}</span>
          <span className="text-sky-700 dark:text-sky-400">float: {stats.floats}</span>
          <span className={stats.missing > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : ''}>
            missing: {stats.missing}
          </span>
          <span className={stats.negative > 0 ? 'text-red-700 dark:text-red-400 font-semibold' : ''}>
            negative: {stats.negative}
          </span>
        </div>
        <span>
          SHA-256: {(cell.codeHash || 'unsynced').slice(0, 12)} · {rows.length}×{columns.length}
        </span>
      </div>
    </div>
  );
}
