'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  FileText,
  FileCheck2,
  ShoppingCart,
  Wrench,
  Truck,
  Receipt,
  Share2,
  Plus,
  ExternalLink,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Dialog,
  Input,
  Select,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatDateAMOGE, formatMoney } from '@/lib/amoge-format';
import type { DocType, DocumentRecord, ProjectDetail } from '@/lib/types';

function routeForDocument(doc: DocumentRecord): string {
  switch (doc.docType) {
    case 'FO':
      return `/offers/${doc.id}`;
    case 'PI':
      return `/pi/${doc.id}`;
    case 'PO':
      return `/po/${doc.id}`;
    case 'WO':
      return `/wo/${doc.id}`;
    case 'CHALLAN':
      return `/challans/${doc.id}`;
    case 'DN':
      return `/demand-notes/${doc.id}`;
  }
}

const DOC_META: Record<
  DocType,
  { label: string; icon: React.ComponentType<{ className?: string }>; tone: 'navy' | 'teal' | 'amber' | 'blue' | 'emerald' | 'slate' }
> = {
  FO: { label: 'Financial Offer', icon: FileText, tone: 'navy' },
  PI: { label: 'Proforma Invoice', icon: FileCheck2, tone: 'teal' },
  PO: { label: 'Supplier PO', icon: ShoppingCart, tone: 'amber' },
  WO: { label: 'Work Order', icon: Wrench, tone: 'blue' },
  CHALLAN: { label: 'Delivery Challan', icon: Truck, tone: 'emerald' },
  DN: { label: 'Demand Note', icon: Receipt, tone: 'slate' },
};

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { notify } = useToast();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState<string | null>(null);

  // Share modal
  const [shareOpen, setShareOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [shareAccess, setShareAccess] = useState<'view' | 'edit'>('view');
  const [sharing, setSharing] = useState(false);

  const loadProject = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ project: ProjectDetail }>(`/api/projects/${params.id}`);
      setProject(res.project);
    } catch (err) {
      notify({
        title: 'Project not found',
        description: err instanceof Error ? err.message : 'Unable to load project.',
        kind: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [notify, params.id]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  async function handleCreateOffer() {
    if (!project) return;
    setConverting('FO');
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(
        '/api/documents',
        {
          method: 'POST',
          body: JSON.stringify({ projectId: project.id, docType: 'FO' }),
        }
      );
      router.push(`/offers/${res.document.id}`);
    } catch (err) {
      notify({
        title: 'Could not create Offer',
        description: err instanceof Error ? err.message : 'Please try again.',
        kind: 'error',
      });
    } finally {
      setConverting(null);
    }
  }

  async function handleConvert(sourceOfferId: string, targetType: DocType) {
    setConverting(targetType);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(
        `/api/documents/${sourceOfferId}/convert`,
        {
          method: 'POST',
          body: JSON.stringify({ targetDocType: targetType }),
        }
      );
      notify({
        title: `${DOC_META[targetType].label} created`,
        description: `${res.document.fullRef} created with client details and BOQ items copied over.`,
        kind: 'success',
      });
      router.push(routeForDocument(res.document));
    } catch (err) {
      notify({
        title: `Conversion to ${targetType} failed`,
        description: err instanceof Error ? err.message : 'Please try again.',
        kind: 'error',
      });
    } finally {
      setConverting(null);
    }
  }

  async function handleShare(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !shareEmail.trim()) return;
    setSharing(true);
    try {
      await apiFetch(`/api/projects/${project.id}/share`, {
        method: 'POST',
        body: JSON.stringify({ email: shareEmail.trim().toLowerCase(), access: shareAccess }),
      });
      notify({
        title: 'Project shared',
        description: `Granted ${shareAccess} access to ${shareEmail.trim()}.`,
        kind: 'success',
      });
      setShareEmail('');
      setShareOpen(false);
      void loadProject();
    } catch (err) {
      notify({
        title: 'Share failed',
        description: err instanceof Error ? err.message : 'Could not share project.',
        kind: 'error',
      });
    } finally {
      setSharing(false);
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading project timeline...</div>;
  }

  if (!project) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-slate-600">Project could not be loaded.</p>
        <Link href="/projects" className="mt-3 inline-block text-xs font-semibold text-teal-700 hover:underline">
          ← Back to Projects
        </Link>
      </div>
    );
  }

  const offers = project.documents.filter((d) => d.docType === 'FO');
  const latestOffer = offers[0] || null;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/projects"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Projects
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-teal-700">
              {project.projectCode}
            </span>
            {project.categories.map((cat) => (
              <Badge key={cat} tone="navy">
                {cat}
              </Badge>
            ))}
          </div>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-[#0b1f3a]">
            {project.title}
          </h1>
          <p className="text-xs text-slate-500">
            {project.clientName} {project.siteAddress ? `· ${project.siteAddress}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
            <Share2 className="h-3.5 w-3.5" />
            Share
          </Button>
          <Button variant="emerald" size="sm" loading={converting === 'FO'} onClick={handleCreateOffer}>
            <Plus className="h-4 w-4" />
            New Financial Offer
          </Button>
        </div>
      </div>

      {/* 1-Click Downstream Conversion Panel */}
      {latestOffer ? (
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardHeader
            title={`1-Click Convert from ${latestOffer.fullRef}`}
            subtitle="Client details, BOQ items, H.S. codes, and pricing are copied automatically."
          />
          <CardBody className="flex flex-wrap gap-2 pt-3">
            {(['PI', 'PO', 'WO', 'CHALLAN', 'DN'] as DocType[]).map((target) => {
              const Icon = DOC_META[target].icon;
              return (
                <Button
                  key={target}
                  size="sm"
                  variant="outline"
                  className="bg-white"
                  loading={converting === target}
                  onClick={() => void handleConvert(latestOffer.id, target)}
                >
                  <Icon className="h-3.5 w-3.5 text-teal-700" />
                  Generate {DOC_META[target].label}
                </Button>
              );
            })}
          </CardBody>
        </Card>
      ) : null}

      {/* Connected Document Timeline */}
      <Card>
        <CardHeader
          title="Connected Document Timeline"
          subtitle={`${project.documents.length} linked commercial documents`}
        />
        <div className="divide-y divide-slate-100">
          {project.documents.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No documents created yet. Click <strong>New Financial Offer</strong> above to start.
            </div>
          ) : (
            project.documents.map((doc) => {
              const meta = DOC_META[doc.docType];
              const Icon = meta.icon;
              return (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-[#0b1f3a]">
                      <Icon className="h-4.5 w-4.5" />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={routeForDocument(doc)}
                          className="font-mono text-xs font-bold text-[#0b1f3a] hover:underline"
                        >
                          {doc.fullRef}
                        </Link>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <Badge tone={doc.status === 'sent' ? 'emerald' : 'slate'}>
                          {doc.status.replace('_', ' ').toUpperCase()}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Issue Date: {formatDateAMOGE(doc.issueDate)} · Version V{doc.version}
                        {doc.items?.length ? ` · ${doc.items.length} items` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right tabular-nums">
                      {doc.grandTotalUsd > 0 ? (
                        <p className="text-xs font-bold text-slate-900">
                          {formatMoney(doc.grandTotalUsd, 'USD')}
                        </p>
                      ) : null}
                      {doc.grandTotalBdt > 0 ? (
                        <p className="text-[11px] font-medium text-emerald-700">
                          {formatMoney(doc.grandTotalBdt, 'BDT')}
                        </p>
                      ) : null}
                    </div>
                    <Link href={routeForDocument(doc)}>
                      <Button size="xs" variant="outline">
                        Open
                        <ExternalLink className="h-3 w-3" />
                      </Button>
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Card>

      {/* Share Modal */}
      <Dialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Share Project"
        subtitle="Share this project with AMOGE teammates."
        maxWidth="max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setShareOpen(false)}>
              Cancel
            </Button>
            <Button variant="emerald" loading={sharing} onClick={handleShare}>
              Grant Access
            </Button>
          </>
        }
      >
        <form onSubmit={handleShare} className="space-y-3">
          <Input
            label="Teammate Email"
            type="email"
            placeholder="colleague@ge-bd.com"
            value={shareEmail}
            onChange={(e) => setShareEmail(e.target.value)}
            required
          />
          <Select
            label="Permission Level"
            value={shareAccess}
            onChange={(e) => setShareAccess(e.target.value as 'view' | 'edit')}
            options={[
              { value: 'view', label: 'View Only' },
              { value: 'edit', label: 'Can Edit' },
            ]}
          />
        </form>
      </Dialog>
    </div>
  );
}
