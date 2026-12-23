'use client';

import React, { useEffect, useState } from 'react';
import {
  Terminal,
  Play,
  Lock,
  Unlock,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import { Badge, Button, Card, Dialog, Input, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';

interface SqlResultSet {
  command: string;
  rowCount: number;
  fields: string[];
  rows: Record<string, unknown>[];
}

interface SqlExecResponse {
  unlocked: boolean;
  durationMs: number;
  results: SqlResultSet[];
}

const SQL_PRESETS: Array<{ label: string; sql: string }> = [
  {
    label: 'Enable pg_trgm + Price Search Index',
    sql: `CREATE EXTENSION IF NOT EXISTS pg_trgm;\nCREATE INDEX IF NOT EXISTS catalog_items_desc_trgm_idx\n  ON catalog_items USING gin (description_text gin_trgm_ops);`,
  },
  {
    label: 'Catalog Summary',
    sql: `SELECT source, category, COUNT(*) AS items\nFROM catalog_items\nGROUP BY source, category\nORDER BY source, category;`,
  },
  {
    label: 'List Public Tables',
    sql: `SELECT tablename\nFROM pg_tables\nWHERE schemaname = 'public'\nORDER BY tablename;`,
  },
];

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export default function AdminSqlPage() {
  const { notify } = useToast();

  const [sqlText, setSqlText] = useState(SQL_PRESETS[0]!.sql);
  const [unlocked, setUnlocked] = useState(false);
  const [checkingUnlock, setCheckingUnlock] = useState(true);
  const [running, setRunning] = useState(false);

  const [results, setResults] = useState<SqlResultSet[] | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pgMeta, setPgMeta] = useState<{
    code?: string | null;
    detail?: string | null;
    hint?: string | null;
    position?: string | null;
  } | null>(null);

  // Once-per-session password modal
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ unlocked: boolean }>('/api/admin/sql')
      .then((res) => {
        if (active) setUnlocked(Boolean(res.unlocked));
      })
      .catch(() => {
        if (active) setUnlocked(false);
      })
      .finally(() => {
        if (active) setCheckingUnlock(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function executeSql(providedPassword?: string) {
    const trimmed = sqlText.trim();
    if (!trimmed) {
      notify({ title: 'Enter a SQL statement first', kind: 'warning' });
      return;
    }

    // If not unlocked yet and no password provided, open the one-time password modal
    if (!unlocked && !providedPassword) {
      setPwError(null);
      setPasswordInput('');
      setPwModalOpen(true);
      return;
    }

    setRunning(true);
    setErrorMsg(null);
    setPgMeta(null);
    setPwError(null);

    try {
      const res = await fetch('/api/admin/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sql: trimmed,
          ...(providedPassword ? { password: providedPassword } : {}),
        }),
      });

      const payload = (await res.json()) as {
        data?: SqlExecResponse;
        error?: string;
        requiresPassword?: boolean;
        unlocked?: boolean;
        pgError?: {
          code?: string | null;
          detail?: string | null;
          hint?: string | null;
          position?: string | null;
        };
      };

      if (payload.requiresPassword) {
        setUnlocked(false);
        setPwModalOpen(true);
        setPwError(payload.error || 'Please confirm your password.');
        return;
      }

      if (!res.ok) {
        if (payload.unlocked) {
          setUnlocked(true);
          setPwModalOpen(false);
          setPasswordInput('');
        }
        setResults(null);
        setDurationMs(null);
        setErrorMsg(payload.error || `SQL execution failed (${res.status})`);
        setPgMeta(payload.pgError ?? null);
        return;
      }

      const data = payload.data;
      if (data) {
        setUnlocked(Boolean(data.unlocked));
        setResults(data.results || []);
        setDurationMs(data.durationMs ?? 0);
        setPwModalOpen(false);
        setPasswordInput('');
        notify({
          title: 'SQL executed',
          description: `${data.results.length} statement(s) completed in ${data.durationMs}ms`,
          kind: 'success',
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error while executing SQL.');
    } finally {
      setRunning(false);
    }
  }

  function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordInput) {
      setPwError('Please enter your admin password.');
      return;
    }
    void executeSql(passwordInput);
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-[#0b1f3a]" />
            <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Admin SQL Console</h1>
          </div>
          <p className="text-xs text-slate-500">
            Run PostgreSQL queries directly from the Admin Panel. Password re-verification is required once per login session.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {checkingUnlock ? (
            <Badge tone="slate">Checking session...</Badge>
          ) : unlocked ? (
            <Badge tone="emerald">
              <Unlock className="mr-1 inline h-3 w-3" />
              Session Unlocked
            </Badge>
          ) : (
            <Badge tone="amber">
              <Lock className="mr-1 inline h-3 w-3" />
              Password Required Once
            </Badge>
          )}
        </div>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <Zap className="h-3.5 w-3.5 text-amber-600" />
          Quick SQL:
        </span>
        {SQL_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => setSqlText(preset.sql)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* SQL Editor */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2">
          <span className="text-xs font-semibold text-slate-700">SQL Editor (PostgreSQL 16)</span>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setSqlText('');
                setResults(null);
                setErrorMsg(null);
                setPgMeta(null);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </Button>
            <Button
              variant="emerald"
              size="sm"
              loading={running}
              onClick={() => void executeSql()}
            >
              <Play className="h-3.5 w-3.5" />
              Execute SQL (Ctrl+Enter)
            </Button>
          </div>
        </div>
        <textarea
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void executeSql();
            }
          }}
          rows={7}
          spellCheck={false}
          placeholder="Write SQL here (supports multiple semicolon-separated statements)..."
          className="w-full resize-y border-0 bg-[#0b1f3a] p-4 font-mono text-xs leading-relaxed text-emerald-100 placeholder:text-slate-400 focus:outline-none"
        />
      </Card>

      {/* Error Box */}
      {errorMsg ? (
        <Card className="border-rose-200 bg-rose-50 p-4">
          <div className="flex items-start gap-2.5 text-xs text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="space-y-1">
              <p className="font-semibold">{errorMsg}</p>
              {pgMeta?.code ? (
                <p className="font-mono text-[11px] text-rose-700">SQLSTATE: {pgMeta.code}</p>
              ) : null}
              {pgMeta?.detail ? <p className="text-[11px]">Detail: {pgMeta.detail}</p> : null}
              {pgMeta?.hint ? <p className="text-[11px]">Hint: {pgMeta.hint}</p> : null}
            </div>
          </div>
        </Card>
      ) : null}

      {/* Results */}
      {results ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span className="font-semibold">
              Executed {results.length} {results.length === 1 ? 'statement' : 'statements'}
            </span>
            {durationMs !== null ? (
              <span className="text-slate-500">({durationMs} ms)</span>
            ) : null}
          </div>

          {results.map((res, idx) => (
            <Card key={idx} className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
                <span className="font-mono font-semibold text-[#0b1f3a]">
                  Statement #{idx + 1} — {res.command}
                </span>
                <Badge tone="slate">
                  {res.rowCount} {res.rowCount === 1 ? 'row' : 'rows'}
                  {res.rows.length < res.rowCount ? ` (showing first ${res.rows.length})` : ''}
                </Badge>
              </div>
              {res.fields.length > 0 ? (
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="sticky top-0 bg-[#0b1f3a] text-white">
                      <tr>
                        {res.fields.map((f) => (
                          <th key={f} className="px-3 py-2 text-left font-mono text-[11px] font-semibold">
                            {f}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {res.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={res.fields.length}
                            className="px-3 py-6 text-center text-slate-400"
                          >
                            0 rows returned
                          </td>
                        </tr>
                      ) : (
                        res.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-slate-50">
                            {res.fields.map((f) => (
                              <td
                                key={f}
                                className="max-w-md truncate px-3 py-1.5 font-mono text-[11px] text-slate-800"
                                title={formatCell(row[f])}
                              >
                                {row[f] === null || row[f] === undefined ? (
                                  <span className="italic text-slate-400">NULL</span>
                                ) : (
                                  formatCell(row[f])
                                )}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-3 text-xs text-slate-600">
                  Command <span className="font-mono font-semibold">{res.command}</span> completed successfully.
                </p>
              )}
            </Card>
          ))}
        </div>
      ) : null}

      {/* One-time Session Password Confirmation Dialog */}
      <Dialog
        open={pwModalOpen}
        onClose={() => {
          if (!running) setPwModalOpen(false);
        }}
        title="Confirm Admin Password"
        subtitle="Required once per login session before executing SQL."
        maxWidth="max-w-sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setPwModalOpen(false)} disabled={running}>
              Cancel
            </Button>
            <Button variant="emerald" loading={running} onClick={handlePasswordSubmit}>
              <Unlock className="h-3.5 w-3.5" />
              Unlock &amp; Run SQL
            </Button>
          </>
        }
      >
        <form onSubmit={handlePasswordSubmit} className="space-y-3">
          {pwError ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {pwError}
            </div>
          ) : null}
          <Input
            autoFocus
            label="Admin Password"
            type="password"
            autoComplete="current-password"
            placeholder="Re-enter your password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            required
          />
          <p className="text-[11px] text-slate-500">
            Once verified, you won&apos;t be asked again during this login session.
          </p>
        </form>
      </Dialog>
    </div>
  );
}
