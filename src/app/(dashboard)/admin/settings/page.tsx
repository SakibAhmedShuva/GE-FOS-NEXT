'use client';

import React, { useEffect, useState } from 'react';
import { Settings, Save, Upload } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import type { CompanyProfile, Signatory, SystemCategory, TncTemplate } from '@/lib/types';

export default function AdminSettingsPage() {
  const { notify } = useToast();
  const [tab, setTab] = useState<'company' | 'signatories' | 'tnc' | 'covers'>('company');

  const [profile, setProfile] = useState<CompanyProfile>({
    id: 'default',
    legalName: 'AMO Green Energy Limited',
    addressLine: 'House 101, Masjid Road, DOHS Banani, Dhaka-1212',
    headerPhone: '+88029850836',
    footerPhone: '+880 1781-469951',
    email: 'sales@ge-bd.com',
    website: 'www.ge-bd.com',
    primaryHex: '#0b1f3a',
    accentHex: '#059669',
    defaultFxRate: 122,
    defaultCustomsDutyPct: 35,
  });
  const [signatories, setSignatories] = useState<Signatory[]>([]);
  const [tncs, setTncs] = useState<TncTemplate[]>([]);
  const [saving, setSaving] = useState(false);

  // Cover upload
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverTitle, setCoverTitle] = useState('');
  const [coverCat, setCoverCat] = useState<SystemCategory>('FDS');
  const [uploadingCover, setUploadingCover] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{
          profile?: CompanyProfile;
          signatories?: Signatory[];
          tncTemplates?: TncTemplate[];
        }>('/api/admin/settings');
        if (active) {
          if (res.profile) setProfile(res.profile);
          setSignatories(res.signatories || []);
          setTncs(res.tncTemplates || []);
        }
      } catch {
        // retain seeded Banani DOHS defaults for display
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function saveProfile() {
    setSaving(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ profile }),
      });
      notify({ title: 'Company profile & FX defaults saved', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save settings.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadCover(e: React.FormEvent) {
    e.preventDefault();
    if (!coverFile) return;
    setUploadingCover(true);
    try {
      const formData = new FormData();
      formData.append('file', coverFile);
      formData.append('title', coverTitle.trim() || coverFile.name.replace(/\.pdf$/i, ''));
      formData.append('category', coverCat);
      await apiFetch('/api/covers', { method: 'POST', body: formData });
      notify({ title: 'Cover PDF uploaded', kind: 'success' });
      setCoverFile(null);
      setCoverTitle('');
    } catch (err) {
      notify({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload cover PDF.',
        kind: 'error',
      });
    } finally {
      setUploadingCover(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-[#0b1f3a]" />
            <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Company Settings</h1>
          </div>
          <p className="text-xs text-slate-500">
            Manage corporate letterhead details, signatories, T&amp;C templates, cover pages, and default exchange rates.
          </p>
        </div>
        <Tabs<'company' | 'signatories' | 'tnc' | 'covers'>
          tabs={[
            { id: 'company', label: 'Company & FX' },
            { id: 'signatories', label: 'Signatories' },
            { id: 'tnc', label: 'T&C Templates' },
            { id: 'covers', label: 'Cover PDFs' },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>

      {tab === 'company' ? (
        <Card>
          <CardHeader
            title="Corporate Profile & FX / Duty Defaults"
            actions={
              <Button variant="emerald" size="sm" loading={saving} onClick={() => void saveProfile()}>
                <Save className="h-3.5 w-3.5" />
                Save Settings
              </Button>
            }
          />
          <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Legal Name"
              value={profile.legalName}
              onChange={(e) => setProfile({ ...profile, legalName: e.target.value })}
            />
            <Input
              label="Email"
              value={profile.email}
              onChange={(e) => setProfile({ ...profile, email: e.target.value })}
            />
            <div className="sm:col-span-2">
              <Input
                label="Corporate Office Address"
                value={profile.addressLine}
                onChange={(e) => setProfile({ ...profile, addressLine: e.target.value })}
              />
            </div>
            <Input
              label="Header Phone"
              value={profile.headerPhone}
              onChange={(e) => setProfile({ ...profile, headerPhone: e.target.value })}
            />
            <Input
              label="Footer Phone"
              value={profile.footerPhone}
              onChange={(e) => setProfile({ ...profile, footerPhone: e.target.value })}
            />
            <Input
              label="Website"
              value={profile.website}
              onChange={(e) => setProfile({ ...profile, website: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Default FX (BDT/USD)"
                type="number"
                step="0.01"
                value={profile.defaultFxRate}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    defaultFxRate: Number.parseFloat(e.target.value) || 0,
                  })
                }
              />
              <Input
                label="Default Customs Duty %"
                type="number"
                step="0.1"
                value={profile.defaultCustomsDutyPct}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    defaultCustomsDutyPct: Number.parseFloat(e.target.value) || 0,
                  })
                }
              />
            </div>
          </CardBody>
        </Card>
      ) : null}

      {tab === 'signatories' ? (
        <Card>
          <CardHeader
            title="Authorized Signatories"
            subtitle="Each signature image is linked to its signatory's name and designation on exported documents."
          />
          <div className="divide-y divide-slate-100">
            {signatories.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                No authorized signatories configured yet.
              </p>
            ) : (
              signatories.map((sig) => (
                <div key={sig.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {sig.fullName} <span className="font-mono text-teal-700">({sig.code})</span>
                    </p>
                    <p className="text-slate-500">
                      {sig.designation} · {sig.companyLabel}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {sig.defaultDocTypes.map((dt) => (
                      <Badge key={dt} tone="navy">
                        {dt}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      ) : null}

      {tab === 'tnc' ? (
        <Card>
          <CardHeader
            title="Terms & Conditions Templates"
            subtitle="Manage standard Terms & Conditions templates used across offers and invoices."
          />
          <CardBody className="space-y-4">
            {tncs.length === 0 ? (
              <p className="text-center text-xs text-slate-500">
                No custom T&amp;C templates loaded yet.
              </p>
            ) : (
              tncs.map((tpl) => (
                <div key={tpl.id} className="rounded-lg border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0b1f3a]">{tpl.sectionTitle}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone="teal">
                        {tpl.docType} · v{tpl.version}
                      </Badge>
                      <Button
                        size="xs"
                        variant="emerald"
                        loading={saving}
                        onClick={async () => {
                          setSaving(true);
                          try {
                            await apiFetch('/api/admin/settings', {
                              method: 'PATCH',
                              body: JSON.stringify({
                                tnc: { id: tpl.id, clauses: tpl.clauses || [] },
                              }),
                            });
                            notify({ title: `Saved ${tpl.sectionTitle}`, kind: 'success' });
                          } catch (err) {
                            notify({
                              title: 'Save failed',
                              description: err instanceof Error ? err.message : 'Unable to save T&C.',
                              kind: 'error',
                            });
                          } finally {
                            setSaving(false);
                          }
                        }}
                      >
                        <Save className="h-3 w-3" />
                        Save
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    rows={5}
                    value={(tpl.clauses || []).join('\n')}
                    onChange={(e) => {
                      const nextLines = e.target.value.split('\n');
                      setTncs((prev) =>
                        prev.map((item) =>
                          item.id === tpl.id ? { ...item, clauses: nextLines } : item
                        )
                      );
                    }}
                    className="text-xs"
                  />
                </div>
              ))
            )}
          </CardBody>
        </Card>
      ) : null}

      {tab === 'covers' ? (
        <Card>
          <CardHeader title="Upload Cover Page" subtitle="Uploaded cover pages are automatically sized to A4 when attached to an offer." />
          <CardBody>
            <form onSubmit={handleUploadCover} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Input
                label="Cover Title"
                value={coverTitle}
                onChange={(e) => setCoverTitle(e.target.value)}
                placeholder="e.g., NAFFCO FDS Corporate 2026"
              />
              <Select
                label="System Category"
                value={coverCat}
                onChange={(e) => setCoverCat(e.target.value as SystemCategory)}
                options={[
                  { value: 'FDS', label: 'FDS' },
                  { value: 'FPS', label: 'FPS' },
                  { value: 'FD', label: 'FD' },
                  { value: 'FC', label: 'FC' },
                  { value: 'MISC', label: 'MISC' },
                ]}
              />
              <div className="flex flex-col justify-end">
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                  className="text-xs text-slate-600"
                  required
                />
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" variant="emerald" size="sm" loading={uploadingCover}>
                  <Upload className="h-3.5 w-3.5" />
                  Upload Cover PDF
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
