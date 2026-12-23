'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  FolderKanban,
  Sparkles,
  CheckSquare,
  Database,
  Settings,
  ScrollText,
  Bell,
  MessageSquare,
  Search,
  LogOut,
  X,
  Send,
  Menu,
  Users,
  Tag,
  Terminal,
} from 'lucide-react';
import { Badge, Button, Input, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { cn, formatDateAMOGE } from '@/lib/amoge-format';
import type { ChatMessage, NotificationItem, SessionUser } from '@/lib/types';

const CatalogDrawer = dynamic(
  () => import('@/components/boq-grid/catalog-drawer').then((m) => m.CatalogDrawer),
  { ssr: false }
);

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/projects', label: 'Projects & Pipeline', icon: FolderKanban },
  { href: '/price-list', label: 'Price List', icon: Tag },
  { href: '/copilot', label: 'AMOGE Copilot', icon: Sparkles },
  { href: '/reviews', label: 'Reviews & Approvals', icon: CheckSquare },
  { href: '/admin/catalog', label: 'Master Catalog & H.S.', icon: Database, adminOnly: true },
  { href: '/admin/settings', label: 'Company Settings', icon: Settings, adminOnly: true },
  { href: '/admin/audit-log', label: 'Audit Log', icon: ScrollText, adminOnly: true },
  { href: '/admin/sql', label: 'SQL Console', icon: Terminal, adminOnly: true },
];

export function DashboardShell({
  children,
  initialUser = null,
}: {
  children: React.ReactNode;
  initialUser?: SessionUser | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { notify, playInboundChime } = useToast();

  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Notifications
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Global Price List Search Drawer (lazy-loaded only when opened)
  const [priceSearchOpen, setPriceSearchOpen] = useState(false);

  // SSE Team Chat Floating Widget
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatRecipient, setChatRecipient] = useState<string>('all');
  const [chatDraft, setChatDraft] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatConnected, setChatConnected] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Stable refs so SSE never tears down & reconnects on callback identity changes
  const notifyRef = useRef(notify);
  const chimeRef = useRef(playInboundChime);
  useEffect(() => {
    notifyRef.current = notify;
    chimeRef.current = playInboundChime;
  }, [notify, playInboundChime]);

  const openPriceListSearch = useCallback(() => {
    const ev = new CustomEvent('amoge:open-catalog-cmdk', { cancelable: true });
    const notHandledByWorkbench = window.dispatchEvent(ev);
    if (notHandledByWorkbench) {
      setPriceSearchOpen(true);
    }
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for Price List & Catalog Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPriceListSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openPriceListSearch]);

  // Capture-phase Escape handler: closes Team Chat / Notifications even when cursor is inside an input
  useEffect(() => {
    if (!chatOpen && !notifOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (chatOpen) {
          e.preventDefault();
          setChatOpen(false);
        } else if (notifOpen) {
          e.preventDefault();
          setNotifOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [chatOpen, notifOpen]);

  // Load notifications in parallel (and only fetch /api/auth/me if server didn't hydrate user)
  useEffect(() => {
    let active = true;
    const tasks: Promise<unknown>[] = [];

    if (!initialUser) {
      tasks.push(
        apiFetch<{ user: SessionUser }>('/api/auth/me')
          .then((me) => {
            if (active) setUser(me.user);
          })
          .catch(() => {
            // Let middleware handle redirects
          })
      );
    }

    tasks.push(
      apiFetch<{ notifications: NotificationItem[] }>('/api/notifications')
        .then((list) => {
          if (active) setNotifications(list.notifications || []);
        })
        .catch(() => {
          // keep empty gracefully
        })
    );

    void Promise.all(tasks);
    return () => {
      active = false;
    };
  }, [initialUser]);

  // Load chat history when widget opens
  const loadChatHistory = useCallback(async () => {
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>('/api/chat');
      setChatMessages(data.messages || []);
    } catch {
      // ignore if endpoint offline
    }
  }, []);

  useEffect(() => {
    if (chatOpen) {
      void loadChatHistory();
    }
  }, [chatOpen, loadChatHistory]);

  // Single deferred SSE subscription once user.id is known (prevents duplicate connection & avoids starving initial page load)
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;

    const timer = window.setTimeout(() => {
      es = new EventSource('/api/chat/stream', { withCredentials: true });
      es.onopen = () => setChatConnected(true);
      es.onerror = () => setChatConnected(false);

      es.addEventListener('chat_message', (ev) => {
        try {
          const msg = JSON.parse((ev as MessageEvent).data) as ChatMessage;
          setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          if (msg.senderId !== userId) {
            chimeRef.current();
            notifyRef.current({
              title: `Message from ${msg.senderName}`,
              description: msg.body.slice(0, 80),
              kind: 'info',
            });
          }
        } catch {
          // ignore malformed event
        }
      });

      es.addEventListener('notification', (ev) => {
        try {
          const item = JSON.parse((ev as MessageEvent).data) as NotificationItem;
          setNotifications((prev) => (prev.some((n) => n.id === item.id) ? prev : [item, ...prev]));
          if (item.type === 'chat' || item.type === 'review' || item.type === 'approval') {
            chimeRef.current();
          }
          notifyRef.current({ title: item.title, description: item.body, kind: 'info' });
        } catch {
          // ignore malformed event
        }
      });
    }, 600);

    return () => {
      window.clearTimeout(timer);
      if (es) {
        es.close();
      }
      setChatConnected(false);
    };
  }, [userId]);

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, chatOpen]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const isAdmin = user?.role === 'admin';

  async function markAllRead() {
    try {
      await apiFetch('/api/notifications', { method: 'PATCH', body: JSON.stringify({ markAllRead: true }) });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    const trimmedBody = chatDraft.trim();
    const trimmedRecipient = chatRecipient.trim() || 'all';
    if (!trimmedBody) return;

    if (trimmedRecipient !== 'all' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedRecipient)) {
      notify({
        title: 'Invalid recipient',
        description: 'Enter a valid teammate email or type "all" to broadcast to everyone.',
        kind: 'warning',
      });
      return;
    }

    setChatSending(true);
    try {
      const sent = await apiFetch<{ message: ChatMessage }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ recipient: trimmedRecipient, body: trimmedBody }),
      });
      setChatMessages((prev) => [...prev, sent.message]);
      setChatDraft('');
    } catch (err) {
      notify({
        title: 'Could not send message',
        description: err instanceof Error ? err.message : 'Please try again.',
        kind: 'error',
      });
    } finally {
      setChatSending(false);
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // proceed to login page
    }
    router.push('/login');
    router.refresh();
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen ? (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-60 flex-col bg-[#0b1f3a] text-slate-100 transition-transform lg:static lg:translate-x-0 no-print',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          <Link href="/projects" className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/amoge_logo_dark_bg.png"
              alt="AMOGE"
              className="h-8 w-auto max-w-[116px] shrink-0 object-contain"
            />
            <div className="min-w-0 leading-tight border-l border-white/15 pl-2">
              <p className="truncate text-[11px] font-semibold tracking-tight text-white">Ops</p>
              <p className="truncate text-[9px] text-slate-300">Portal</p>
            </div>
          </Link>
          <button
            type="button"
            className="rounded p-1 text-slate-300 hover:bg-white/10 lg:hidden cursor-pointer"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setSidebarOpen(false)}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors',
                  active
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-3">
          <div className="mb-2 rounded-md bg-white/5 px-3 py-2">
            <p className="truncate text-xs font-semibold text-white">{user?.name || 'AMOGE User'}</p>
            <p className="truncate text-[10px] text-slate-300">{user?.email || ''}</p>
            <Badge tone="emerald" className="mt-1.5 border-emerald-400/30 bg-emerald-500/20 text-emerald-200">
              {user?.role ? user.role.replace('_', ' ').toUpperCase() : 'LOADING'}
            </Badge>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            className="w-full justify-start text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 shadow-xs no-print">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={openPriceListSearch}
              className="flex h-8 w-56 items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-500 hover:border-slate-300 hover:bg-white sm:w-72 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5" />
                Search Price List...
              </span>
              <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Notification Bell Popover */}
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative px-2.5"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4 text-slate-700" />
                {unreadCount > 0 ? (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                ) : null}
              </Button>

              {notifOpen ? (
                <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2">
                    <span className="text-xs font-semibold text-slate-900">Notifications</span>
                    {unreadCount > 0 ? (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    ) : null}
                  </div>
                  <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-center text-xs text-slate-500">No notifications yet.</p>
                    ) : (
                      notifications.slice(0, 20).map((n) => (
                        <div
                          key={n.id}
                          className={cn('px-3.5 py-2.5 text-xs', !n.read && 'bg-emerald-50/50')}
                        >
                          <p className="font-semibold text-slate-900">{n.title}</p>
                          <p className="mt-0.5 text-slate-600">{n.body}</p>
                          <p className="mt-1 text-[10px] text-slate-400">{formatDateAMOGE(n.createdAt)}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Team Chat Toggle */}
            <Button
              variant={chatOpen ? 'emerald' : 'outline'}
              size="sm"
              onClick={() => setChatOpen((o) => !o)}
            >
              <MessageSquare className="h-4 w-4" />
              <span className="hidden sm:inline">Team Chat</span>
            </Button>
          </div>
        </header>

        {/* Page Body */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {/* Global Price List Search Drawer (lazy-mounted only when opened) */}
      {priceSearchOpen ? (
        <CatalogDrawer
          open={priceSearchOpen}
          onClose={() => setPriceSearchOpen(false)}
          isAdmin={isAdmin}
        />
      ) : null}

      {/* Compact Floating Team Chat Widget */}
      {chatOpen ? (
        <aside
          role="dialog"
          aria-label="AMOGE Team Chat"
          className="fixed right-4 bottom-4 z-50 flex h-[460px] max-h-[calc(100vh-5rem)] w-[calc(100vw-2rem)] sm:w-[360px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl ring-1 ring-slate-900/5 no-print"
        >
          <div className="flex items-center justify-between border-b border-white/10 bg-[#0b1f3a] px-3.5 py-2.5 text-white">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-emerald-300" />
              <div className="leading-tight">
                <p className="text-xs font-semibold">AMOGE Team Chat</p>
                <p className="text-[10px] text-slate-300">
                  {chatConnected ? 'Online' : 'Reconnecting...'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setChatOpen(false)}
              title="Close (Esc)"
              className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              aria-label="Close team chat"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="workbench-scroll flex-1 space-y-2 overflow-y-auto bg-slate-50/80 p-3">
            {chatMessages.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 text-center">
                <p className="text-xs text-slate-500">
                  No messages yet. Start a conversation or broadcast to all.
                </p>
              </div>
            ) : (
              chatMessages.map((msg) => {
                const mine = user && msg.senderId === user.id;
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'max-w-[85%] rounded-lg border px-2.5 py-1.5 text-xs shadow-xs',
                      mine
                        ? 'ml-auto border-emerald-200 bg-emerald-50 text-slate-900'
                        : 'mr-auto border-slate-200 bg-white text-slate-900'
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span className="font-semibold text-slate-700">{msg.senderName}</span>
                      <span>
                        {msg.recipient === 'all' ? '→ ALL' : `→ ${msg.recipient}`}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          <form onSubmit={handleSendChat} className="space-y-1.5 border-t border-slate-200 bg-white p-2.5">
            <div className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <Input
                type="text"
                value={chatRecipient}
                onChange={(e) => setChatRecipient(e.target.value)}
                placeholder='Type "all" or teammate email'
                aria-label="Chat recipient"
                className="h-8 text-xs"
              />
              {isAdmin ? (
                <Button
                  type="button"
                  size="xs"
                  variant={chatRecipient === 'all' ? 'emerald' : 'outline'}
                  onClick={() => setChatRecipient('all')}
                >
                  All
                </Button>
              ) : null}
            </div>
            <div className="flex gap-1.5">
              <Input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder="Write a message..."
                className="h-8 text-xs"
              />
              <Button type="submit" variant="primary" size="sm" loading={chatSending}>
                <Send className="h-3.5 w-3.5" />
              </Button>
            </div>
          </form>
        </aside>
      ) : null}
    </div>
  );
}
