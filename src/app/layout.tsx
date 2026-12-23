import type { Metadata } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/ui/primitives';

export const metadata: Metadata = {
  title: 'AMOGE Commercial Operations Platform',
  description:
    'AMO Green Energy Limited — Offers, Proforma Invoices, Supplier POs, Work Orders, Delivery Challans, Demand Notes & AI Copilot',
  icons: {
    icon: '/favicon.ico',
    shortcut: '/favicon.ico',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased bg-slate-50 text-slate-900">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
