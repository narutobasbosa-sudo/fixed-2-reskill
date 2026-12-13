import {
  BarChart3,
  Bell,
  BookOpen,
  Compass,
  LogOut,
  Menu,
  MessageSquare,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { DiscoverMatches } from './components/DiscoverMatches';
import { ExchangesWorkspace } from './components/ExchangesWorkspace';
import { LandingAuth } from './components/LandingAuth';
import { ModerationConsole } from './components/ModerationConsole';
import { SkillsPortfolio } from './components/SkillsPortfolio';
import { apiRequest, setSessionTokens } from './lib/api';
import { wsClient } from './lib/wsClient';
import type { NotificationItem, UserProfile, UserRole } from './types';

type RouteView = 'discover' | 'exchanges' | 'skills' | 'moderation' | 'admin';

interface NavItem {
  id: RouteView;
  label: string;
  roles: UserRole[];
  icon: typeof Compass;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'discover', label: 'Discover Matches', roles: ['STUDENT', 'MODERATOR', 'ADMIN'], icon: Compass },
  { id: 'exchanges', label: 'Exchanges & Chat', roles: ['STUDENT', 'MODERATOR', 'ADMIN'], icon: MessageSquare },
  { id: 'skills', label: 'Skills & Portfolio', roles: ['STUDENT', 'MODERATOR', 'ADMIN'], icon: BookOpen },
  { id: 'moderation', label: 'Moderation Queue', roles: ['MODERATOR', 'ADMIN'], icon: ShieldAlert },
  { id: 'admin', label: 'Admin Analytics', roles: ['ADMIN'], icon: BarChart3 },
];

function getInitialRoute(): RouteView {
  const hash = window.location.hash.replace('#/', '') as RouteView;
  if (['discover', 'exchanges', 'skills', 'moderation', 'admin'].includes(hash)) {
    return hash;
  }
  return 'discover';
}

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [activeRoute, setActiveRoute] = useState<RouteView>(getInitialRoute);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  // Attempt silent session restoration via HttpOnly refresh cookie on boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/v1/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({}),
        });
        if (res.ok && active) {
          const data = (await res.json()) as { accessToken: string; refreshToken: string; user: UserProfile };
          setSessionTokens(data.accessToken, data.refreshToken);
          setUser(data.user);
        }
      } catch {
        // Not signed in yet
      } finally {
        if (active) setBootstrapping(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiRequest<{ notifications: NotificationItem[] }>('/notifications');
      setNotifications(data.notifications);
    } catch {
      // Ignore notification fetch errors
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      wsClient.disconnect();
      return;
    }

    wsClient.connect();
    loadNotifications();

    const unsub = wsClient.subscribe((event) => {
      if (event.type === 'notification:new' || event.type === 'exchange:created' || event.type === 'exchange:updated') {
        loadNotifications();
      }
    });

    // Enforce default landing route per role if current route is unauthorized
    if (user.role === 'MODERATOR' && activeRoute === 'discover') {
      navigateTo('moderation');
    } else if (user.role === 'ADMIN' && activeRoute === 'discover') {
      navigateTo('admin');
    }

    return () => {
      unsub();
    };
  }, [user, loadNotifications]);

  const navigateTo = (route: RouteView) => {
    setActiveRoute(route);
    window.location.hash = `#/${route}`;
    setMobileMenuOpen(false);
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore network errors during logout
    }
    wsClient.disconnect();
    setSessionTokens(null, null);
    setUser(null);
    setNotifications([]);
    setActiveRoute('discover');
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/notifications/read-all', { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // Ignore
    }
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Restoring ReSkill session...
      </div>
    );
  }

  if (!user) {
    return (
      <LandingAuth
        onAuthenticated={(authedUser) => {
          setUser(authedUser);
          if (authedUser.role === 'ADMIN') navigateTo('admin');
          else if (authedUser.role === 'MODERATOR') navigateTo('moderation');
          else navigateTo('discover');
        }}
      />
    );
  }

  const allowedNavItems = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const isRouteAllowed = allowedNavItems.some((item) => item.id === activeRoute);
  const effectiveRoute: RouteView = isRouteAllowed ? activeRoute : allowedNavItems[0].id;
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-xl font-bold tracking-tight text-slate-900">ReSkill</span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1" aria-label="Workspace navigation">
          {allowedNavItems.map((item) => {
            const Icon = item.icon;
            const active = effectiveRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full min-h-[42px] flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">{user.name}</p>
            <p className="text-xs text-slate-500 truncate">
              {user.role} · {user.university || 'ReSkill Member'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold text-slate-900">ReSkill</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {allowedNavItems.map((item) => {
                const Icon = item.icon;
                const active = effectiveRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg ${
                      active ? 'bg-teal-50 text-teal-800 font-semibold' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span className="font-medium text-slate-900">Workspace</span>
              <span className="mx-2">/</span>
              <span>{allowedNavItems.find((i) => i.id === effectiveRoute)?.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0 relative">
            <button
              type="button"
              onClick={() => setShowNotifications((s) => !s)}
              aria-label={`Notifications (${unreadCount} unread)`}
              className="relative min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="ml-1 text-xs font-bold text-teal-700 tabular-nums">{unreadCount}</span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 top-12 w-80 max-w-[90vw] bg-white border border-slate-200 rounded-xl shadow-lg p-4 z-50">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-2">
                  <span className="text-xs font-bold text-slate-900">Notifications</span>
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No notifications yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {notifications.map((n) => (
                      <li key={n.id} className={`py-2.5 text-xs ${n.isRead ? 'text-slate-500' : 'text-slate-900 font-medium'}`}>
                        <p className="font-semibold">{n.title}</p>
                        <p className="mt-0.5 text-slate-600 font-normal">{n.body}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {effectiveRoute === 'discover' && (
            <DiscoverMatches onExchangeCreated={() => navigateTo('exchanges')} />
          )}
          {effectiveRoute === 'exchanges' && <ExchangesWorkspace currentUser={user} />}
          {effectiveRoute === 'skills' && <SkillsPortfolio />}
          {effectiveRoute === 'moderation' && (user.role === 'MODERATOR' || user.role === 'ADMIN') && (
            <ModerationConsole />
          )}
          {effectiveRoute === 'admin' && user.role === 'ADMIN' && <AdminDashboard />}
        </main>
      </div>
    </div>
  );
}
