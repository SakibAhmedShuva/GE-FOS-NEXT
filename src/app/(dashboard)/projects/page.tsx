'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search, FolderKanban, ArrowRight, Building2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Input,
  Select,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatDateAMOGE, formatMoney } from '@/lib/amoge-format';
import {
  SYSTEM_CATEGORIES,
  type ClientRecord,
  type ProjectSummary,
  type SystemCategory,
} from '@/lib/types';

export default function ProjectsPage() {
  const router = useRouter();
  const { notify } = useToast();

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [clientsLoaded, setClientsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Create Project modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [selectedCats, setSelectedCats] = useState<SystemCategory[]>(['FDS']);
  const [creating, setCreating] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const projRes = await apiFetch<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(projRes.projects || []);
    } catch (err) {
      notify({
        title: 'Could not load projects',
        description: err instanceof Error ? err.message : 'Please check your connection and try again.',
        kind: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  // Lazy-load clients only when the New Project modal is actually opened
  useEffect(() => {
    if (!createOpen || clientsLoaded) return;
    let active = true;
    apiFetch<{ clients: ClientRecord[] }>('/api/clients')
      .then((res) => {
        if (active) {
          setClients(res.clients || []);
          setClientsLoaded(true);
        }
      })
      .catch(() => {
        if (active) setClients([]);
      });
    return () => {
      active = false;
    };
  }, [createOpen, clientsLoaded]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (categoryFilter && !p.categories.includes(categoryFilter as SystemCategory)) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.projectCode.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        (p.latestOfferRef || '').toLowerCase().includes(q)
      );
    });
  }, [projects, search, categoryFilter, statusFilter]);

  function toggleCategory(cat: SystemCategory) {
    setSelectedCats((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      notify({ title: 'Project title required', kind: 'warning' });
      return;
    }
    setCreating(true);
    try {
      const res = await apiFetch<{ project: ProjectSummary }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          clientId: clientId || undefined,
          clientName: !clientId ? newClientName.trim() : undefined,
          siteAddress: siteAddress.trim(),
          categories: selectedCats.length > 0 ? selectedCats : ['FDS'],
        }),
      });
      notify({
        title: 'Project created',
        description: `${res.project.projectCode} — ${res.project.title}`,
        kind: 'success',
      });
      setCreateOpen(false);
      setTitle('');
      setNewClientName('');
      setSiteAddress('');
      router.push(`/projects/${res.project.id}`);
    } catch (err) {
      notify({
        title: 'Create project failed',
        description: err instanceof Error ? err.message : 'Unable to create project.',
        kind: 'error',
      });
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Projects &amp; Pipeline</h1>
          <p className="text-xs text-slate-500">
            Track projects from Offer through PI, PO, Work Order, Delivery Challan, and Demand Note.
          </p>
        </div>
        <Button variant="emerald" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New Project
        </Button>
      </div>

      {/* Filters */}
      <Card className="p-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project code, client, title, or offer ref..."
              className="pl-9"
            />
          </div>
          <Select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            options={[
              { value: '', label: 'All Systems' },
              { value: 'FDS', label: 'FDS (Detection)' },
              { value: 'FPS', label: 'FPS (Protection)' },
              { value: 'FD', label: 'FD (Fire Doors)' },
              { value: 'FC', label: 'FC (Fire Curtains)' },
              { value: 'MISC', label: 'MISC' },
            ]}
          />
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: 'All Statuses' },
              { value: 'active', label: 'Active' },
              { value: 'won', label: 'Won' },
              { value: 'on_hold', label: 'On Hold' },
              { value: 'closed', label: 'Closed' },
            ]}
          />
        </div>
      </Card>

      {/* Project Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Project</th>
                <th className="px-4 py-3 text-left font-semibold">Client</th>
                <th className="px-4 py-3 text-left font-semibold">Systems</th>
                <th className="px-4 py-3 text-left font-semibold">Latest Offer</th>
                <th className="px-4 py-3 text-right font-semibold">Value</th>
                <th className="px-4 py-3 text-center font-semibold">Docs</th>
                <th className="px-4 py-3 text-center font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                    Loading projects...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                    <FolderKanban className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    No projects found. Click <strong>New Project</strong> to start.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link
                        href={`/projects/${p.id}`}
                        className="group flex flex-col"
                      >
                        <span className="font-mono text-[11px] font-semibold text-teal-700 group-hover:underline">
                          {p.projectCode}
                        </span>
                        <span className="font-semibold text-slate-900 group-hover:text-[#0b1f3a]">
                          {p.title}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" />
                        {p.clientName}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {p.categories.map((cat) => (
                          <Badge key={cat} tone="navy">
                            {cat}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                      {p.latestOfferRef || '-'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {p.latestOfferValueUsd ? (
                        <p className="font-semibold text-slate-900">
                          {formatMoney(p.latestOfferValueUsd, 'USD')}
                        </p>
                      ) : null}
                      {p.latestOfferValueBdt ? (
                        <p className="text-[11px] text-emerald-700">
                          {formatMoney(p.latestOfferValueBdt, 'BDT')}
                        </p>
                      ) : null}
                      {!p.latestOfferValueUsd && !p.latestOfferValueBdt ? '-' : null}
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums text-slate-700">
                      {p.documentCount}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <Badge
                        tone={
                          p.status === 'won'
                            ? 'emerald'
                            : p.status === 'active'
                            ? 'teal'
                            : p.status === 'on_hold'
                            ? 'amber'
                            : 'slate'
                        }
                      >
                        {p.status.replace('_', ' ').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-500">
                      <Link
                        href={`/projects/${p.id}`}
                        className="inline-flex items-center gap-1 hover:text-[#0b1f3a]"
                      >
                        {formatDateAMOGE(p.updatedAt)}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Create Project Modal */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Commercial Project"
        subtitle="All offers, PIs, POs, WOs, Delivery Challans, and Demand Notes will link inside this project."
        maxWidth="max-w-lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="emerald" loading={creating} onClick={handleCreateProject}>
              Create Project
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreateProject} className="space-y-4">
          <Input
            label="Project Title"
            placeholder="e.g., Apex Footwear Unit-2 FDS & Fire Doors"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <Select
            label="Existing Client (optional)"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            options={[
              { value: '', label: '-- Add new client below --' },
              ...clients.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          {!clientId ? (
            <Input
              label="New Client Name"
              placeholder="Client company legal name"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
            />
          ) : null}
          <Input
            label="Site Address"
            placeholder="Factory / building delivery address"
            value={siteAddress}
            onChange={(e) => setSiteAddress(e.target.value)}
          />
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700">
              System Categories
            </span>
            <div className="flex flex-wrap gap-2">
              {SYSTEM_CATEGORIES.map((cat) => {
                const active = selectedCats.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
