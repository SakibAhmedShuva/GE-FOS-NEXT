import React from 'react';
import { DashboardShell } from '@/components/layout/dashboard-shell';
import { getSessionUser } from '@/lib/auth';
import type { SessionUser } from '@/lib/types';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const safeUser = await getSessionUser();
  const initialUser: SessionUser | null = safeUser
    ? {
        id: safeUser.id,
        name: safeUser.name,
        email: safeUser.email,
        role: safeUser.role,
        mustResetPassword: safeUser.mustResetPassword,
      }
    : null;

  return <DashboardShell initialUser={initialUser}>{children}</DashboardShell>;
}
