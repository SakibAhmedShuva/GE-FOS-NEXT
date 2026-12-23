'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { BoqWorkbench } from '@/components/boq-grid/boq-workbench';
import { apiFetch } from '@/lib/api-client';
import type { DocumentRecord, SessionUser } from '@/lib/types';

export default function OfferEditorPage() {
  const params = useParams<{ id: string }>();
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [docRes, meRes] = await Promise.all([
          apiFetch<{ document: DocumentRecord }>(`/api/documents/${params.id}`),
          apiFetch<{ user: SessionUser }>('/api/auth/me').catch(() => ({ user: null })),
        ]);
        if (active) {
          setDoc(docRes.document);
          setUser(meRes.user);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load Financial Offer.');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [params.id]);

  if (error) {
    return (
      <div className="p-8 text-center text-sm text-rose-600">
        {error}
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">
        Loading BOQ Workbench...
      </div>
    );
  }

  return <BoqWorkbench initialDocument={doc} currentUser={user} />;
}
