'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, MessageSquareWarning, ExternalLink } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatDateAMOGE } from '@/lib/amoge-format';
import type { ReviewRequest, SessionUser } from '@/lib/types';

export default function ReviewsPage() {
  const { notify } = useToast();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<'my' | 'queue'>('my');
  const [reviews, setReviews] = useState<ReviewRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const [actionTarget, setActionTarget] = useState<{
    review: ReviewRequest;
    decision: 'approved' | 'changes_requested';
  } | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await apiFetch<{ user: SessionUser }>('/api/auth/me').catch(() => ({ user: null }));
      const scopeQuery =
        meRes.user && (meRes.user.role === 'admin' || meRes.user.role === 'bd_manager')
          ? '?scope=all'
          : '';
      const revRes = await apiFetch<{ reviews: ReviewRequest[] }>(`/api/reviews${scopeQuery}`);
      setUser(meRes.user);
      setReviews(revRes.reviews || []);
    } catch {
      setReviews([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isAdmin = user?.role === 'admin' || user?.role === 'bd_manager';
  const myReviews = reviews.filter((r) => !user || r.requesterEmail === user.email);
  const pendingQueue = reviews.filter((r) => r.status === 'pending');
  const displayed = tab === 'queue' ? pendingQueue : myReviews;

  async function submitDecision() {
    if (!actionTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/reviews/${actionTarget.review.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: actionTarget.decision,
          reviewerComment: comment.trim(),
        }),
      });
      notify({
        title:
          actionTarget.decision === 'approved'
            ? `Approved ${actionTarget.review.documentRef}`
            : `Requested changes on ${actionTarget.review.documentRef}`,
        kind: actionTarget.decision === 'approved' ? 'success' : 'warning',
      });
      setActionTarget(null);
      setComment('');
      void load();
    } catch (err) {
      notify({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unable to update review.',
        kind: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Reviews &amp; Approvals</h1>
          <p className="text-xs text-slate-500">
            Review, approve, or request changes on commercial documents.
          </p>
        </div>
        <Tabs<'my' | 'queue'>
          tabs={[
            { id: 'my', label: 'My Reviews', badge: myReviews.length },
            ...(isAdmin ? [{ id: 'queue' as const, label: 'Approval Queue', badge: pendingQueue.length }] : []),
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Document</th>
                <th className="px-4 py-3 text-left font-semibold">Project</th>
                <th className="px-4 py-3 text-left font-semibold">Requested By</th>
                <th className="px-4 py-3 text-center font-semibold">Status</th>
                <th className="px-4 py-3 text-left font-semibold">Comments</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Loading review requests...
                  </td>
                </tr>
              ) : displayed.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    No review requests in this view.
                  </td>
                </tr>
              ) : (
                displayed.map((rev) => (
                  <tr key={rev.id}>
                    <td className="px-4 py-3">
                      <Link
                        href={`/offers/${rev.documentId}`}
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#0b1f3a] hover:underline"
                      >
                        {rev.documentRef}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                      <p className="text-[10px] text-slate-400">{formatDateAMOGE(rev.createdAt)}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-800">{rev.projectTitle}</td>
                    <td className="px-4 py-3 text-slate-600">{rev.requesterName}</td>
                    <td className="px-4 py-3 text-center">
                      <Badge
                        tone={
                          rev.status === 'approved'
                            ? 'emerald'
                            : rev.status === 'changes_requested'
                            ? 'rose'
                            : 'amber'
                        }
                      >
                        {rev.status.replace('_', ' ').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {rev.reviewerComment || rev.comment || '-'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {tab === 'queue' && rev.status === 'pending' ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="xs"
                            variant="emerald"
                            onClick={() => {
                              setComment('');
                              setActionTarget({ review: rev, decision: 'approved' });
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve
                          </Button>
                          <Button
                            size="xs"
                            variant="danger"
                            onClick={() => {
                              setComment('');
                              setActionTarget({ review: rev, decision: 'changes_requested' });
                            }}
                          >
                            <MessageSquareWarning className="h-3.5 w-3.5" />
                            Request Changes
                          </Button>
                        </div>
                      ) : (
                        <Link href={`/offers/${rev.documentId}`}>
                          <Button size="xs" variant="outline">
                            Open
                          </Button>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog
        open={Boolean(actionTarget)}
        onClose={() => setActionTarget(null)}
        title={
          actionTarget?.decision === 'approved'
            ? `Approve ${actionTarget.review.documentRef}`
            : `Request Changes — ${actionTarget?.review.documentRef}`
        }
        maxWidth="max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setActionTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={actionTarget?.decision === 'approved' ? 'emerald' : 'danger'}
              loading={submitting}
              onClick={() => void submitDecision()}
            >
              Confirm
            </Button>
          </>
        }
      >
        <Textarea
          label="Reviewer Comment"
          rows={3}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Add pricing feedback, margin notes, or approval conditions..."
        />
      </Dialog>
    </div>
  );
}
