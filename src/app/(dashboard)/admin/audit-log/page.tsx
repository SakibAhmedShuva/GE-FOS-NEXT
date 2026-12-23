'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ScrollText, Search } from 'lucide-react';
import { Badge, Card, Input, Select } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatDateAMOGE } from '@/lib/amoge-format';
import type { AuditLogEntry } from '@/lib/types';

export default function AdminAuditLogPage() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-log');
        if (active) setLogs(res.logs || []);
      } catch {
        if (active) setLogs([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (actionFilter && !entry.action.toLowerCase().includes(actionFilter.toLowerCase())) {
        return false;
      }
      if (!q) return true;
      return (
        (entry.actorName || '').toLowerCase().includes(q) ||
        (entry.actorEmail || '').toLowerCase().includes(q) ||
        (entry.entityRef || '').toLowerCase().includes(q) ||
        (entry.details || '').toLowerCase().includes(q)
      );
    });
  }, [logs, search, actionFilter]);

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div>
        <div className="flex items-center gap-2">
          <ScrollText className="h-5 w-5 text-[#0b1f3a]" />
          <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Export &amp; Edit Audit Log</h1>
        </div>
        <p className="text-xs text-slate-500">
          History of edits, status changes, revisions, PDF/XLSX exports, and admin updates.
        </p>
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, document ref, or action details..."
              className="pl-9"
            />
          </div>
          <Select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            options={[
              { value: '', label: 'All Actions' },
              { value: 'export', label: 'Exports (PDF/XLSX)' },
              { value: 'update', label: 'Edits / Updates' },
              { value: 'sent', label: 'Marked Sent' },
              { value: 'revision', label: 'Revisions' },
              { value: 'review', label: 'Reviews / Approvals' },
            ]}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                <th className="px-4 py-2.5 text-left font-semibold">User</th>
                <th className="px-4 py-2.5 text-left font-semibold">Action</th>
                <th className="px-4 py-2.5 text-left font-semibold">Document Ref</th>
                <th className="px-4 py-2.5 text-left font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Loading audit trail...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                      {formatDateAMOGE(entry.createdAt)}
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900">{entry.actorName || entry.actorEmail}</p>
                      <p className="text-[10px] text-slate-500">{entry.actorEmail}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="teal">{entry.action}</Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] font-semibold text-[#0b1f3a]">
                      {entry.entityRef}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{entry.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
