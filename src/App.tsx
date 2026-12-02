import React, { useState, useEffect, Suspense, useCallback, lazy } from 'react';
import { createBrowserRouter, RouterProvider, useRouteError } from 'react-router';
import { Navigation } from './components/Navigation';

// ── Eagerly loaded (always needed on auth'd shell) ──
import { BackgroundJobProcessor } from './components/BackgroundJobProcessor';
import { ChangePasswordDialog } from './components/ChangePasswordDialog';
import { preloadEmailAccounts, resetEmailPreloader } from './utils/email-preloader';
import { ThemeProvider } from './components/ThemeProvider';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallPrompt } from './components/PWAInstallPrompt';
import { DailyBriefingPopup } from './components/DailyBriefingPopup';
import { Toaster } from './components/ui/sonner';
import ErrorBoundary, { ErrorBoundaryFallback } from './components/ErrorBoundary';
import { toast } from 'sonner';
import { createClient, clearStaleAuthTokens, handleAuthError } from './utils/supabase/client';
import { clearAppSessionToken, getServerHeaders, hasStoredAppSessionToken } from './utils/server-headers';
import { tenantsAPI } from './utils/api';
import { canAccessSpace, initializePermissions, getNormalizedRole } from './utils/permissions';
import type { Session, User as SupabaseUser } from '@supabase/supabase-js';

// ── Eagerly loaded entry & authentication views (guaranteed instant render with no chunk fetch errors) ──
import { LandingPage } from './components/LandingPage';
import { SpaceChooser } from './components/SpaceChooser';
import { SpaceAccessNotice } from './components/SpaceAccessNotice';
import { Login } from './components/Login';
import { MemberLogin } from './components/MemberLogin';
import { FreeSignup } from './components/FreeSignup';

// ── Code-split: lazy-loaded secondary page modules with automatic retry ──
const lazyNamed = <T extends Record<string, any>>(
  factory: () => Promise<T>,
  name: keyof T,
  retries = 2
) => lazy(() => {
  const load = (attemptsLeft: number): Promise<{ default: React.ComponentType<any> }> => {
    return factory()
      .then((m) => ({ default: (m[name] || m.default) as React.ComponentType<any> }))
      .catch((err) => {
        if (attemptsLeft > 0) {
          return new Promise((resolve) => setTimeout(resolve, 500)).then(() => load(attemptsLeft - 1));
        }
        const isDynamicImportError = 
          err.message?.includes('Failed to fetch dynamically imported module') ||
          err.message?.includes('Importing a module script failed') ||
          err.message?.includes('chunk') ||
          err.name === 'TypeError';

        if (isDynamicImportError) {
          const lastReload = sessionStorage.getItem('last-chunk-reload');
          const now = Date.now();
          if (!lastReload || now - parseInt(lastReload, 10) > 10000) {
            sessionStorage.setItem('last-chunk-reload', String(now));
            window.location.reload();
          }
        }
        throw err;
      });
  };
  return load(retries);
});

const PlanSelection = lazyNamed(() => import('./components/subscription/PlanSelection'), 'PlanSelection');

// Lazy load heavy public-facing pages and developmental tools
const OAuthCallback = lazyNamed(() => import('./components/OAuthCallback'), 'OAuthCallback');
const PrivacyPolicy = lazyNamed(() => import('./components/PrivacyPolicy'), 'PrivacyPolicy');
const TermsOfService = lazyNamed(() => import('./components/TermsOfService'), 'TermsOfService');
const CustomerPortal = lazyNamed(() => import('./components/portal/CustomerPortal'), 'CustomerPortal');
const CustomerTrackingPortal = React.lazy(() => import('./components/CustomerTrackingPortal'));
const PublicLandingPage = lazyNamed(() => import('./components/marketing/PublicLandingPage'), 'PublicLandingPage');
const TrackingRedirect = lazyNamed(() => import('./components/TrackingRedirect'), 'TrackingRedirect');
const PublicQuoteView = lazyNamed(() => import('./components/PublicQuoteView'), 'PublicQuoteView');
const PromoSlideshow = lazyNamed(() => import('./components/PromoSlideshow'), 'PromoSlideshow');
const FaviconGenerator = lazyNamed(() => import('./components/FaviconGenerator'), 'FaviconGenerator');
const LandingPageDebug = lazyNamed(() => import('./components/LandingPageDebug'), 'LandingPageDebug');
const LandingPageDiagnostic = lazyNamed(() => import('./components/marketing/LandingPageDiagnostic'), 'LandingPageDiagnostic');
const LandingPageDiagnosticTest = lazyNamed(() => import('./components/marketing/LandingPageDiagnosticTest'), 'LandingPageDiagnosticTest');

const Dashboard = lazyNamed(() => import('./components/Dashboard'), 'Dashboard');
const MainPanels = lazyNamed(() => import('./components/MainPanels'), 'MainPanels');
const Contacts = lazyNamed(() => import('./components/Contacts'), 'Contacts');
const Tasks = lazyNamed(() => import('./components/Tasks'), 'Tasks');
const Appointments = lazyNamed(() => import('./components/Appointments'), 'Appointments');
const Notes = lazyNamed(() => import('./components/Notes'), 'Notes');
const Email = lazyNamed(() => import('./components/Email'), 'Email');
const Marketing = lazyNamed(() => import('./components/Marketing'), 'Marketing');
const Inventory = lazyNamed(() => import('./components/Inventory'), 'Inventory');
const Documents = lazyNamed(() => import('./components/Documents'), 'Documents');
const Users = lazyNamed(() => import('./components/Users'), 'Users');
const Tenants = lazyNamed(() => import('./components/Tenants'), 'Tenants');
const Settings = lazyNamed(() => import('./components/Settings'), 'Settings');
const Reports = lazyNamed(() => import('./components/Reports'), 'Reports');
const Bids = lazyNamed(() => import('./components/Bids'), 'Bids');
const ManagerDashboard = lazyNamed(() => import('./components/ManagerDashboard'), 'ManagerDashboard');
const Security = lazyNamed(() => import('./components/Security'), 'Security');
const AuditLog = lazyNamed(() => import('./components/AuditLog'), 'AuditLog');
const ImportExport = lazyNamed(() => import('./components/ImportExport'), 'ImportExport');
const SubscriptionAgreement = lazyNamed(() => import('./components/SubscriptionAgreement'), 'SubscriptionAgreement');
const ScheduledJobs = lazyNamed(() => import('./components/ScheduledJobs'), 'ScheduledJobs');
const BackgroundImportManager = lazyNamed(() => import('./components/BackgroundImportManager'), 'BackgroundImportManager');
const AITaskSuggestions = lazyNamed(() => import('./components/AITaskSuggestions'), 'AITaskSuggestions');
const AdminFixUsers = lazyNamed(() => import('./components/AdminFixUsers'), 'AdminFixUsers');
const About = lazyNamed(() => import('./components/About'), 'About');
const PortalMessagesAdmin = lazyNamed(() => import('./components/MessagingHub'), 'MessagingHub');
const SubscriptionBilling = lazyNamed(() => import('./components/subscription/SubscriptionBilling'), 'SubscriptionBilling');
const KnowledgeBase = lazyNamed(() => import('./components/KnowledgeBase'), 'KnowledgeBase');
const LogisticsApp = React.lazy(() => import('./components/logistics-app/App'));
// Planners
const KitchenPlanner = lazyNamed(() => import('./components/planners/KitchenPlanner'), 'KitchenPlanner');
const DeckPlanner = lazyNamed(() => import('./components/planners/DeckPlanner'), 'DeckPlanner');
const GaragePlanner = lazyNamed(() => import('./components/planners/GaragePlanner'), 'GaragePlanner');
const ShedPlanner = lazyNamed(() => import('./components/planners/ShedPlanner'), 'ShedPlanner');
const RoofPlanner = lazyNamed(() => import('./components/planners/RoofPlanner'), 'RoofPlanner');
const InteriorFinishingPlanner = lazyNamed(() => import('./components/planners/InteriorFinishingPlanner'), 'InteriorFinishingPlanner');

export type UserRole = 'standard_user' | 'manager' | 'director' | 'admin' | 'super_admin' | 'marketing' | 'designer' | 'Picker' | 'Driver' | 'Dispatcher';

function normalizeAppUserRole(rawRole: unknown, email?: string): UserRole {
  const raw = String(rawRole || '').trim();
  const lower = raw.toLowerCase();
  if (lower === 'dispatcher') return 'Dispatcher';
  if (lower === 'driver') return 'Driver';
  if (lower === 'picker') return 'Picker';
  return getNormalizedRole(rawRole, email);
}

export interface User {
  id: string;
  email: string;
  role: UserRole;
  full_name?: string;
  avatar_url?: string;
  organization_id?: string;
  // Add camelCase alias for components
  organizationId?: string;
}

export interface Organization {
  id: string;
  name: string;
  ai_suggestions_enabled?: boolean;
  appointments_enabled?: boolean;
  documents_enabled?: boolean;
  marketing_enabled?: boolean;
  inventory_enabled?: boolean;
  import_export_enabled?: boolean;
  project_wizards_enabled?: boolean;
  user_mode?: 'single' | 'multi';
}

const supabase = createClient();
const PRIMARY_ORG_UUID = '34638283-7b3d-47e2-bec8-a9e600e28c4a';

function normalizeOrgId(rawOrgId?: string | null): string {
  const trimmed = String(rawOrgId || '').trim();
  if (!trimmed || trimmed === 'rona_atlantic' || trimmed === 'org_001' || trimmed === 'default-org' || trimmed === 'default_org') {
    return PRIMARY_ORG_UUID;
  }
  return trimmed;
}

function sanitizeCachedUser<T extends { avatar_url?: string }>(u: T): T {
  if (typeof u.avatar_url === 'string' && u.avatar_url.length > 16384) {
    const { avatar_url: _omitted, ...rest } = u;
    return rest as T;
  }
  return u;
}

// Loading fallback for lazy-loaded planner modules
// (force recompile v2)
function PlannerLoading() {
  return (
    <div className="flex items-center justify-center h-96">
      <div className="text-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto mb-3"></div>
        <p className="text-slate-500 text-sm">Loading 3D Planner...</p>
      </div>
    </div>
  );
}

// Error boundary that wraps each lazy-loaded planner so a failed dynamic
// import only affects that planner, not the entire app.
class PlannerErrorBoundary extends React.Component<
  { children: React.ReactNode; onNavigate: (view: string) => void; plannerKey: string },
  { hasError: boolean }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: any, info: any) {
  }
  componentDidUpdate(prevProps: { plannerKey: string }) {
    // Reset error state when switching to a different planner
    if (prevProps.plannerKey !== this.props.plannerKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center h-96">
          <div className="text-center max-w-md mx-auto p-6">
            <div className="w-14 h-14 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-4">
              <svg className="w-7 h-7 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-slate-800 mb-2">3D Planner Unavailable</h3>
            <p className="text-slate-500 text-sm mb-4">
              The 3D planner module could not be loaded. This feature requires additional dependencies that may not be available in this environment.
            </p>
            <button
              onClick={() => this.props.onNavigate('dashboard')}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm hover:bg-blue-700 transition-colors"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Check if accessing special public routes (no auth required)
function getPublicRoute(): React.ReactElement | null {
  const urlParams = new URLSearchParams(window.location.search);
  const path = window.location.pathname;

  // OAuth callback: detect by path OR by ?code=&state= params on any path
  // (handles hosting platforms without SPA routing, e.g. Vercel without rewrites)
  if (path === '/oauth-callback') return <OAuthCallback />;
  if (urlParams.has('code') && urlParams.has('state') && !urlParams.has('view')) {
    return <OAuthCallback />;
  }

  const isLandingPage = path.startsWith('/landing/');
  const landingPageSlug = isLandingPage ? path.split('/landing/')[1]?.split('?')[0] : null;
  if (isLandingPage && landingPageSlug) return <PublicLandingPage slug={landingPageSlug} />;

  const landingPageQuerySlug = urlParams.get('slug');
  if (urlParams.get('view') === 'landing' && landingPageQuerySlug) return <PublicLandingPage slug={landingPageQuerySlug} />;

  if (urlParams.get('view') === 'redirect') return <TrackingRedirect />;
  if (urlParams.get('view') === 'promo') return <PromoSlideshow />;
  if (urlParams.get('view') === 'public-quote') return <PublicQuoteView />;
  if (urlParams.get('view') === 'favicon-generator') return <FaviconGenerator />;
  if (urlParams.get('view') === 'landing-page-debug') return <LandingPageDebug />;
  if (urlParams.get('view') === 'landing-page-diagnostic') return <LandingPageDiagnostic />;
  if (urlParams.get('view') === 'landing-page-diagnostic-test') return <LandingPageDiagnosticTest />;
  if (urlParams.get('view') === 'member-login' || path === '/member-login') return null; // handled in main App flow
  if (urlParams.get('view') === 'privacy-policy' || path === '/privacy-policy') return <PrivacyPolicy />;
  if (urlParams.get('view') === 'terms-of-service' || path === '/terms-of-service') return <TermsOfService />;
  if (urlParams.get('view') === 'customer-portal' || path === '/portal') return <CustomerPortal />;
  if (
    path === '/track' ||
    path.startsWith('/track/') ||
    path === '/tracking' ||
    path.startsWith('/tracking/') ||
    urlParams.get('view') === 'track' ||
    urlParams.get('view') === 'tracking'
  ) {
    return (
      <React.Suspense fallback={<div className="h-screen w-screen flex items-center justify-center bg-slate-950 text-white font-medium">Loading ProSpaces Tracking Portal...</div>}>
        <CustomerTrackingPortal />
      </React.Suspense>
    );
  }
  if (
    path.startsWith('/logistics') ||
    path.startsWith('/driver') ||
    urlParams.get('view') === 'driver' ||
    urlParams.get('view') === 'logistics' ||
    urlParams.get('tab') === 'driver'
  ) {
    return (
      <React.Suspense fallback={<div className="h-screen w-screen flex items-center justify-center bg-slate-900 text-white font-medium">Loading Logistics...</div>}>
        <LogisticsApp />
      </React.Suspense>
    );
  }

  return null;
}

// Wrapper to enforce desktop-only view for planners
function DesktopOnlyPlanner({ children }: { children: React.ReactNode }) {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isMobile) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 text-center bg-slate-50">
        <div className="w-16 h-16 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center mb-4">
          <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-slate-800 mb-2">Desktop Only</h2>
        <p className="text-slate-600 max-w-md">
          The 3D Planners require a larger screen for the best experience. Please switch to a desktop or laptop computer to use this feature.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}

export function AppContent() {
  const [session, setSession] = useState<Session | null>(null);

  // Check if user chose NOT to keep logged in and the browser tab/process was terminated
  const shouldForceLogoff = () => {
    try {
      const isSessionActive = sessionStorage.getItem('prospaces_session_active');
      const keepLoggedIn = localStorage.getItem('prospaces_keep_logged_in');
      if (!isSessionActive && keepLoggedIn === 'false') {
        return true;
      }
    } catch {
      // Ignore
    }
    return false;
  };

  const [user, setUser] = useState<User | null>(() => {
    try {
      if (shouldForceLogoff()) {
        return null;
      }
      const cached = localStorage.getItem('prospaces_cached_user');
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [organization, setOrganization] = useState<Organization | null>(() => {
    try {
      if (shouldForceLogoff()) {
        return null;
      }
      const cached = localStorage.getItem('prospaces_cached_organization');
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  // Synchronize authenticated user profile to local storage for instant loading next time
  useEffect(() => {
    try {
      if (user) {
        localStorage.setItem('prospaces_cached_user', JSON.stringify(sanitizeCachedUser(user)));
      } else {
        localStorage.removeItem('prospaces_cached_user');
      }
    } catch {
      // Ignore storage errors safely
    }
  }, [user]);

  // Synchronize authenticated organization settings to local storage for instant loading
  useEffect(() => {
    try {
      if (organization) {
        localStorage.setItem('prospaces_cached_organization', JSON.stringify(organization));
      } else {
        localStorage.removeItem('prospaces_cached_organization');
      }
    } catch {
      // Ignore storage errors safely
    }
  }, [organization]);

  const [currentView, setCurrentView] = useState(() => {
    // Restore persisted view on refresh (only if there's a session hint)
    const saved = sessionStorage.getItem('prospaces_current_view');
    return (saved && saved !== 'landing' && saved !== 'login' && saved !== 'member-login') ? saved : 'landing';
  });

  // Listen for hash changes to support navigation fallback (e.g., from ImportExport)
  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === '#scheduled-jobs') {
        setCurrentView('scheduled-jobs');
      }
      // Add more hash-based navigation if needed
    };
    window.addEventListener('hashchange', handleHashChange);
    // Check on mount in case hash is already set
    handleHashChange();
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);
  const [loading, setLoading] = useState(() => {
    try {
      // If there is no Supabase auth token in localStorage, we can safely bypass the loading mask
      // and display the landing page immediately to avoid a flickering spinner.
      const hasAuthToken = Object.keys(localStorage).some(key => key.includes('-auth-token'));
      if (!hasAuthToken) {
        return false;
      }
      // If we have both a cached user and cached organization, we can initialize loading to false,
      // displaying the authenticated shell instantly while we validate sessions in the background.
      const cachedUser = localStorage.getItem('prospaces_cached_user');
      if (cachedUser) {
        return false;
      }
    } catch {
      // Fallback if localStorage access is blocked/disabled
    }
    return true;
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    const saved = localStorage.getItem('prospaces_sidebar_collapsed');
    return saved === 'true';
  });
  const [showChangePassword, setShowChangePassword] = useState(false);

  // Stable callback references to prevent unnecessary child re-renders
  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed(prev => !prev);
  }, []);

  // Persist currentView to sessionStorage whenever it changes
  useEffect(() => {
    if (currentView && currentView !== 'landing' && currentView !== 'login' && currentView !== 'member-login') {
      sessionStorage.setItem('prospaces_current_view', currentView);
    }
  }, [currentView]);

  // Persist sidebar collapsed state
  useEffect(() => {
    localStorage.setItem('prospaces_sidebar_collapsed', String(isSidebarCollapsed));
  }, [isSidebarCollapsed]);

  // Check if URL indicates a specific entry view on mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const path = window.location.pathname;
    const requestedView = urlParams.get('view');

    if (requestedView === 'member-login' || path === '/member-login') {
      setCurrentView('member-login');
      return;
    }

    if (requestedView === 'space-chooser') {
      setCurrentView('space-chooser');
    }
  }, []);

  useEffect(() => {
    // High-level safety timeout to prevent permanent loading screens in case of network/domain failure
    const loadSafetyTimer = setTimeout(() => {
      setLoading(false);
    }, 3000);

    const isSessionActive = sessionStorage.getItem('prospaces_session_active');
    const keepLoggedIn = localStorage.getItem('prospaces_keep_logged_in');

    if (!isSessionActive && keepLoggedIn === 'false') {
      // User closed browser/tab without 'Keep me logged in' checked
      localStorage.removeItem('prospaces_cached_user');
      localStorage.removeItem('prospaces_cached_organization');
      localStorage.removeItem('prospaces_keep_logged_in');
      localStorage.removeItem('prospaces_active_user');
      localStorage.removeItem('prospaces_active_tenant');
      setUser(null);
      setOrganization(null);
      setSession(null);
      setLoading(false);
      clearTimeout(loadSafetyTimer);
      supabase.auth.signOut().catch(() => {});
      return;
    }

    sessionStorage.setItem('prospaces_session_active', 'true');

    const hydrateServerSessionIfMissing = async () => {
      try {
        const headers = await getServerHeaders();
        const hasClientSessionHint =
          hasStoredAppSessionToken() ||
          Boolean(localStorage.getItem('prospaces_cached_user')) ||
          Boolean(localStorage.getItem('prospaces_active_user'));

        if (!hasClientSessionHint) {
          const statusResp = await fetch('/api/auth/session-status', {
            method: 'GET',
            headers,
            credentials: 'same-origin',
          });
          if (!statusResp.ok) return;
          const statusData = await statusResp.json().catch(() => ({}));
          if (!statusData?.authenticated) {
            return;
          }
        }

        const resp = await fetch('/api/auth/session-profile', {
          method: 'GET',
          headers,
          credentials: 'same-origin',
        });
        if (resp.ok) {
          const data = await resp.json().catch(() => ({}));
          if (data?.success && data?.user) {
            const normOrgId = normalizeOrgId(data.user.organization_id || data.user.organizationId);
            const normRole = getNormalizedRole(data.user.role, data.user.email);
            const hydratedUser: User = {
              id: data.user.id,
              email: data.user.email,
              role: normRole,
              full_name: data.user.full_name || data.user.name || data.user.email?.split('@')[0] || 'User',
              avatar_url: data.user.avatar_url,
              organization_id: normOrgId,
              organizationId: normOrgId,
            };
            if (data.session?.access_token && data.session?.refresh_token) {
              try {
                const { data: setSessData } = await supabase.auth.setSession({
                  access_token: data.session.access_token,
                  refresh_token: data.session.refresh_token,
                });
                if (setSessData?.session) {
                  setSession(setSessData.session);
                }
              } catch {}
            }
            localStorage.setItem('currentOrgId', normOrgId);
            const safeCachedUser = sanitizeCachedUser(hydratedUser);
            localStorage.setItem('prospaces_cached_user', JSON.stringify(safeCachedUser));
            localStorage.setItem('prospaces_active_user', JSON.stringify({ ...safeCachedUser, name: safeCachedUser.full_name }));
            await initializePermissions(normRole).catch(() => {});
            setUser(hydratedUser);
            try {
              const { tenant } = await tenantsAPI.getById(normOrgId);
              if (tenant) setOrganization(tenant);
            } catch {}
            setCurrentView((prev) => {
              if (!prev || prev === 'landing' || prev === 'login' || prev === 'member-login') {
                const savedView = sessionStorage.getItem('prospaces_current_view');
                return (savedView && savedView !== 'landing' && savedView !== 'login' && savedView !== 'member-login')
                  ? savedView
                  : 'space-chooser';
              }
              return prev;
            });
            return;
          }
        }
        if (resp.status === 401) {
          // Only clear stale unauthenticated cache if there is no active session
          setUser((prevUser) => {
            if (prevUser) {
              localStorage.removeItem('prospaces_cached_user');
              localStorage.removeItem('prospaces_active_user');
            }
            return null;
          });
        }
      } catch {}
    };

    // Check active session
    supabase.auth.getSession().then(async ({ data: { session }, error }) => {
      if (error) {
        handleAuthError(error);
        handleLogout();
        setLoading(false);
        clearTimeout(loadSafetyTimer);
        return;
      }
      
      setSession(session);
      if (session?.user) {
        loadUserData(session.user).finally(() => {
          clearTimeout(loadSafetyTimer);
        });
      } else {
        await hydrateServerSessionIfMissing();
        setLoading(false);
        clearTimeout(loadSafetyTimer);
      }
    }).catch((err) => {
      handleAuthError(err);
      setLoading(false);
      clearTimeout(loadSafetyTimer);
    });

      // Listen for auth changes
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT' || event === 'USER_DELETED') {
          clearStaleAuthTokens();
          // Clear state immediately
          setShowChangePassword(false);
          setSession(null);
          setUser(null);
          setOrganization(null);
          setCurrentView('landing');
          setLoading(false);
          sessionStorage.removeItem('prospaces_current_view');
          return;
        }

        // For token refreshes (e.g. tab regains focus), just update the session
        // reference — do NOT reload user data or reset the current view.
        if (event === 'TOKEN_REFRESHED') {
          setSession(session);
          return;
        }

        if (session?.user) {
          setSession(session);
          loadUserData(session.user);
        }
      });

    return () => subscription.unsubscribe();
  }, []);

  // Periodically check if user needs to change password (in case admin resets while user is logged in)
  useEffect(() => {
    if (!user || !session) return;

    const checkPasswordChangeRequired = async () => {
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('needs_password_change, temp_password')
          .eq('id', user.id)
          .single();

        if (profile?.needs_password_change === true && profile?.temp_password && !showChangePassword) {
          setShowChangePassword(true);
        } else if (profile?.needs_password_change === true && !profile?.temp_password) {
          try {
            await supabase
              .from('profiles')
              .update({ needs_password_change: false })
              .eq('id', user.id);
          } catch {}
        }
      } catch (error) {
        // Silently fail - this is just a background check
      }
    };

    // Check immediately
    checkPasswordChangeRequired();

    // Then check every 5 minutes (reduced from 30s to minimize background DB queries)
    const interval = setInterval(checkPasswordChangeRequired, 300000);

    return () => clearInterval(interval);
  }, [user?.id, !!session]);

  // Check if trial has expired and redirect to plan selection
  useEffect(() => {
    if (!user || !session || currentView === 'plan-selection') return;

    const checkTrialExpiration = async () => {
      try {
        // Dynamically import to avoid circular dependencies
        const { getCurrentSubscription } = await import('./utils/subscription-client');
        const sub = await getCurrentSubscription();

        // If user is on a trial and it has expired, redirect to plan selection
        if (sub?.status === 'trialing' && sub.trial_end) {
          const trialEndDate = new Date(sub.trial_end);
          if (trialEndDate < new Date()) {
            // Trial has expired - redirect to plan selection
            setCurrentView('plan-selection');
          }
        }
      } catch (error) {
        // Silently fail - this is just a background check
      }
    };

    // Check immediately on mount
    checkTrialExpiration();

    // Then check every minute
    const interval = setInterval(checkTrialExpiration, 60000);

    return () => clearInterval(interval);
  }, [user?.id, !!session]);

  const loadUserData = async (supabaseUser: SupabaseUser, isInitialLoad = true) => {
    const safetyTimer = setTimeout(() => setLoading(false), 8000);
    try {
      let profile: any = null;
      try {
        const { data: profById, error } = await supabase
          .from('profiles')
          .select('id, email, role, organization_id, manager_id, needs_password_change, temp_password, name, avatar_url')
          .eq('id', supabaseUser.id)
          .maybeSingle();
        if (!error && profById) {
          profile = profById;
        } else if (supabaseUser.email) {
          const { data: profByEmail } = await supabase
            .from('profiles')
            .select('id, email, role, organization_id, manager_id, needs_password_change, temp_password, name, avatar_url')
            .ilike('email', supabaseUser.email)
            .limit(1)
            .maybeSingle();
          if (profByEmail) {
            profile = { ...profByEmail, id: supabaseUser.id };
          }
        }
      } catch (err) {
        console.warn('Direct profile lookup failed in App.tsx:', err);
      }

      if (!profile) {
        try {
          const headers = await getServerHeaders();
          const resp = await fetch('/api/auth/session-profile', {
            method: 'GET',
            headers,
            credentials: 'same-origin',
          });
          if (resp.ok) {
            const spData = await resp.json().catch(() => ({}));
            if (spData?.success && spData?.user) {
              profile = {
                id: spData.user.id || supabaseUser.id,
                email: spData.user.email || supabaseUser.email,
                role: spData.user.role,
                name: spData.user.full_name || spData.user.name,
                avatar_url: spData.user.avatar_url,
                organization_id: spData.user.organization_id || spData.user.organizationId,
                manager_id: null,
                needs_password_change: false,
                temp_password: null,
              };
            }
          }
        } catch {}
      }

      if (!profile) {
        let kvUser: any = null;
        try {
          if (supabaseUser.email) {
            const { data: emailData } = await supabase
              .from('kv_store_8405be07')
              .select('value')
              .eq('key', 'user:email:' + supabaseUser.email.toLowerCase().trim())
              .maybeSingle();
            if (emailData && emailData.value) {
              const userId = emailData.value;
              const { data: userData } = await supabase
                .from('kv_store_8405be07')
                .select('value')
                .eq('key', 'user:' + userId)
                .maybeSingle();
              if (userData && userData.value) {
                kvUser = userData.value;
              }
            }
          }
        } catch (kvErr) {
          console.error('Failed to resolve user from KV store in App.tsx fallback:', kvErr);
        }

        const preservedRole =
          user &&
          user.email &&
          supabaseUser.email &&
          user.email.toLowerCase().trim() === supabaseUser.email.toLowerCase().trim()
            ? user.role
            : undefined;

        profile = {
          id: supabaseUser.id,
          email: supabaseUser.email,
          role: kvUser?.role || supabaseUser.user_metadata?.role || preservedRole || 'standard_user',
          name: kvUser?.name || supabaseUser.user_metadata?.name || supabaseUser.user_metadata?.full_name || user?.full_name || supabaseUser.email?.split('@')[0],
          avatar_url: kvUser?.avatar_url || supabaseUser.user_metadata?.avatar_url || user?.avatar_url,
          organization_id: normalizeOrgId(kvUser?.organizationId || supabaseUser.user_metadata?.organization_id || user?.organization_id),
          manager_id: null,
          needs_password_change: false,
          temp_password: null,
        };
      }

      if (profile) {
        const normalizedRole = normalizeAppUserRole(profile.role, profile.email || supabaseUser.email);
        profile.role = normalizedRole;
        // Check if user needs to change password only if temp_password is set
        if (profile.needs_password_change === true && profile.temp_password) {
          setShowChangePassword(true);
        } else {
          setShowChangePassword(false);
          if (profile.needs_password_change === true) {
            // Auto-clear stale flag
            try {
              await supabase
                .from('profiles')
                .update({ needs_password_change: false, temp_password: null })
                .eq('id', profile.id);
            } catch {}
          }
        }

        const normProfileOrgId = normalizeOrgId(profile.organization_id);
        // Persist orgId to localStorage BEFORE initializing permissions,
        // so the permissions module can use the real org ID for server lookups.
        localStorage.setItem('currentOrgId', normProfileOrgId);

        // Initialize permissions and fetch organization details concurrently to drastically reduce initial load latency.
        const permissionsPromise = initializePermissions(profile.role);
        
        let orgPromise = Promise.resolve(null);
        if (normProfileOrgId) {
          orgPromise = supabase
            .from('organizations')
            .select('*')
            .eq('id', normProfileOrgId)
            .maybeSingle()
            .then(({ data }) => data)
            .catch(() => null);
        }

        const [, org] = await Promise.all([
          permissionsPromise.catch((err) => {
            console.warn('Permissions init fallback:', err);
            return null;
          }),
          orgPromise
        ]);

        // Load user preferences to get profile picture
        // Note: user_preferences table may not exist; profile.avatar_url is the primary source
        let avatarUrl = profile.avatar_url;

        setUser({
          id: profile.id,
          email: profile.email,
          role: profile.role,
          full_name: profile.name,
          avatar_url: avatarUrl,
          organization_id: normProfileOrgId,
          // Add camelCase alias for components
          organizationId: normProfileOrgId,
        });

        if (org) {
          setOrganization(org);
        }

        // Only set the default view on initial login — never on data refreshes,
        // otherwise switching tabs / token refreshes would kick the user back to home.
        if (isInitialLoad) {
          // If there's a persisted view from sessionStorage (page refresh), keep it.
          // Only set the default view on a fresh login (no saved view).
          const savedView = sessionStorage.getItem('prospaces_current_view');
          if (savedView && savedView !== 'landing' && savedView !== 'login' && savedView !== 'member-login') {
            setCurrentView(savedView);
          } else {
            setCurrentView('space-chooser');
          }
        }

        // Eagerly preload email accounts + trigger background sync so the
        // Email tab is ready instantly when the user navigates to it.
        try {
          preloadEmailAccounts();
        } catch (preloadErr) {
        }
      }
    } catch (error) {
    } finally {
      clearTimeout(safetyTimer);
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    setShowChangePassword(false);
    setUser(null);
    setOrganization(null);
    setCurrentView('member-login');
    setSession(null);

    try {
      // Clear persisted view and auth session state so user is logged off completely
      sessionStorage.removeItem('prospaces_current_view');
      sessionStorage.removeItem('prospaces_session_active');
      sessionStorage.removeItem('prospaces_keep_logged_in');
      sessionStorage.removeItem('accessed_from_crm');
      localStorage.removeItem('prospaces_cached_user');
      localStorage.removeItem('prospaces_cached_organization');
      localStorage.removeItem('prospaces_keep_logged_in');
      localStorage.removeItem('prospaces_active_user');
      localStorage.removeItem('prospaces_active_tenant');
      localStorage.removeItem('prospaces_crm_user');
      localStorage.removeItem('currentOrgId');
      sessionStorage.clear();

      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('sb-') || key.includes('-auth-token') || key.startsWith('prospaces_active_') || key.startsWith('prospaces_cached_'))) {
          localStorage.removeItem(key);
        }
      }

      // Reset email preloader cache
      try {
        resetEmailPreloader();
      } catch (err) {}
    } catch (e) {}

    try {
      clearAppSessionToken();
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      }).catch(() => {});
      await supabase.auth.signOut();
    } catch (error) {
      console.warn("Supabase signOut error on logout:", error);
    }
  };

  // Handle public routes (no auth needed) - checked AFTER hooks
  const publicRoute = getPublicRoute();
  if (publicRoute) {
    return (
      <ErrorBoundary>
        <Suspense fallback={
          <div
            className="min-h-screen flex items-center justify-center bg-[#0A0F1D]"
            style={{ background: 'linear-gradient(135deg, #0A0F1D 0%, #111827 40%, #0A0F1D 100%)' }}
          >
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
          </div>
        }>
          {publicRoute}
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (loading) {
    return (
      <ThemeProvider userId={user?.id} forceDark={!user}>
        <div
          className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0A0F1D] text-slate-700 dark:text-slate-200"
        >
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
            <p className="text-slate-600 dark:text-slate-300">Loading...</p>
          </div>
        </div>
      </ThemeProvider>
    );
  }

  const handleMemberLogin = async (user: User, token: string, passedSession?: Session | null) => {
    const rawOrgId = user.organizationId || user.organization_id || '';
    const orgId = (!rawOrgId || rawOrgId === 'rona_atlantic' || rawOrgId === 'org_001' || rawOrgId === 'default-org' || rawOrgId === 'default_org')
      ? '34638283-7b3d-47e2-bec8-a9e600e28c4a'
      : rawOrgId;
    if (orgId) {
      localStorage.setItem('currentOrgId', orgId);
    }

    const normalizedRole = normalizeAppUserRole(user.role, user.email);
    const normalizedUser: User = {
      ...user,
      role: normalizedRole,
      organization_id: orgId,
      organizationId: orgId,
    };

    const resolvedName = normalizedUser.full_name || normalizedUser.email?.split('@')[0] || 'User';
    const logisticsUserObj = {
      id: normalizedUser.id,
      name: resolvedName,
      full_name: resolvedName,
      email: normalizedUser.email,
      role: normalizedUser.role || 'standard_user',
      phone: '(902) 555-0199',
      status: 'Active',
      associatedStoreId: 'DC-WINAMILL',
      organization_id: orgId,
      organizationId: orgId,
    };

    try {
      const safeCachedUser = sanitizeCachedUser(normalizedUser);
      localStorage.setItem('prospaces_cached_user', JSON.stringify(safeCachedUser));
      localStorage.setItem('prospaces_active_user', JSON.stringify(logisticsUserObj));
      if (!localStorage.getItem('prospaces_active_tenant')) {
        localStorage.setItem('prospaces_active_tenant', JSON.stringify({
          id: orgId,
          name: 'RONA Atlantic Logistics',
          code: 'RONA',
          description: 'Corporate logistics tracking for RONA distributor and dealer stores in Atlantic Canada.',
          logoBadge: '🏢',
          regionalFocus: 'Atlantic Canada (Dartmouth, Tantallon, Halifax, PEI)',
          primaryColor: 'blue'
        }));
      }
    } catch (e) {
      console.error('Failed syncing logistics session on CRM login:', e);
    }

    sessionStorage.setItem('prospaces_session_active', 'true');
    sessionStorage.setItem('prospaces_current_view', 'space-chooser');

    // 1. Establish session state immediately so UI transitions synchronously
    if (passedSession) {
      setSession(passedSession);
    } else {
      setSession({
        access_token: token || 'authenticated-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'refresh-token',
        user: {
          id: normalizedUser.id,
          app_metadata: {},
          user_metadata: { name: normalizedUser.full_name, role: normalizedUser.role, organization_id: orgId },
          aud: 'authenticated',
          created_at: new Date().toISOString(),
          email: normalizedUser.email,
        } as any
      } as Session);
    }

    // Set user and view synchronously
    setUser(normalizedUser);
    setCurrentView('space-chooser');

    // Background asynchronous initialization
    initializePermissions(normalizedUser.role).catch((permErr) => {
      console.warn('Permissions init fallback:', permErr);
    });

    if (orgId) {
      supabase
        .from('organizations')
        .select('*')
        .eq('id', orgId)
        .maybeSingle()
        .then(async ({ data: org }) => {
          if (org) {
            setOrganization(org);
          } else {
            try {
              const { tenant } = await tenantsAPI.getById(orgId);
              if (tenant) setOrganization(tenant);
            } catch {}
          }
        })
        .catch(async () => {
          try {
            const { tenant } = await tenantsAPI.getById(orgId);
            if (tenant) setOrganization(tenant);
          } catch {}
        });
    }
  };

  if (!user) {
    return (
      <ErrorBoundary>
        <ThemeProvider userId={undefined} forceDark={true}>
          <Toaster />
          <Suspense fallback={
            <div
              className="min-h-screen flex items-center justify-center bg-[#0A0F1D] text-slate-200"
              style={{ background: 'linear-gradient(135deg, #0A0F1D 0%, #111827 40%, #0A0F1D 100%)' }}
            >
              <div className="text-center">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
                <p className="text-slate-300 font-sans">Loading...</p>
              </div>
            </div>
          }>
            {currentView === 'member-login' || currentView === 'space-chooser' ? (
              <MemberLogin
                onLogin={handleMemberLogin}
                onBack={() => setCurrentView('landing')}
              />
            ) : currentView === 'login' ? (
              <Login 
                onBack={() => setCurrentView('landing')} 
                onLogin={handleMemberLogin} 
              />
            ) : currentView === 'free-signup' ? (
              <FreeSignup
                onSignupSuccess={() => setCurrentView('member-login')}
                onBack={() => setCurrentView('landing')}
              />
            ) : (
              <LandingPage 
                onGetStarted={() => setCurrentView('free-signup')} 
                onMemberLogin={() => setCurrentView('member-login')} 
              />
            )}
          </Suspense>
        </ThemeProvider>
      </ErrorBoundary>
    );
  }

  const canAccessSalesSpace = canAccessSpace('sales', user.role, 'view');

  const renderAuthenticatedContent = () => {
    if (!canAccessSalesSpace && currentView !== 'space-chooser') {
      return (
        <SpaceAccessNotice
          spaceName="Sales Space"
          accentColorClass="bg-blue-600"
          mode="access-denied"
          message="You are signed in, but your account does not currently have access to Sales Space. Please choose another space or contact your administrator if you need access."
        />
      );
    }

    if (currentView === 'plan-selection') {
      return (
        <PlanSelection
          onSelectPlan={async (planId) => {
            const toastId = toast.loading('Upgrading subscription to ' + planId + '...');
            try {
              const { upgradeFromTrial } = await import('./utils/subscription-client');
              const res = await upgradeFromTrial(planId);
              if (res.success) {
                toast.success('Your subscription has been successfully upgraded!', { id: toastId });
                setTimeout(() => {
                  window.location.reload();
                }, 1000);
              } else {
                toast.error('Could not complete upgrade. Please try again or contact support.', { id: toastId });
              }
            } catch (err: any) {
              console.error('Subscription upgrade failed:', err);
              toast.error(err.message || 'Error occurred during upgrade', { id: toastId });
              throw err;
            }
          }}
          onContactSupport={() => {
            window.location.href = 'mailto:support@prospacescrm.ca';
          }}
          onLogout={handleLogout}
        />
      );
    }

    if (currentView === 'space-chooser') {
      return (
        <>
          <SpaceChooser
            userRole={user.role}
            onSelectSalesSpace={() => setCurrentView('main-panels')}
            onSelectDesignSpace={() => { window.location.href = '/project-wizards'; }}
            onSelectMarketingSpace={() => { window.location.href = '/marketing'; }}
            onSelectInsightsSpace={() => { window.location.href = '/insights'; }}
            onSelectInventorySpace={() => { window.location.href = '/inventory'; }}
            onSelectITSpace={() => { window.location.href = '/it'; }}
            onSelectMessagingSpace={() => { setCurrentView('messages'); }}
            onSelectLogisticsSpace={() => {
              if (user) {
                try {
                  localStorage.setItem('prospaces_cached_user', JSON.stringify(user));
                  const activeTenant = {
                    id: (user.organization_id && user.organization_id !== 'rona_atlantic' && user.organization_id !== 'org_001') ? user.organization_id : '34638283-7b3d-47e2-bec8-a9e600e28c4a',
                    name: 'RONA Atlantic Logistics',
                    code: 'RONA',
                    description: 'Corporate logistics tracking for RONA distributor and dealer stores in Atlantic Canada.',
                    logoBadge: '🏢',
                    regionalFocus: 'Atlantic Canada (Dartmouth, Tantallon, Halifax, PEI)',
                    primaryColor: 'blue'
                  };
                  const activeUser = {
                    id: user.id || "USR-57008",
                    name: user.full_name || user.name || (user.email ? user.email.split('@')[0] : "George Campbell"),
                    email: user.email || "george.campbell@ronaatlantic.ca",
                    role: ((user.role === 'SUPER_ADMIN' || user.role === 'Super_Admin' || user.role === 'super_admin' || user.email === 'superadmin@prospaces.com') && !user.email?.toLowerCase().includes('george.campbell'))
                      ? "SUPER_ADMIN"
                      : ((user.role === 'admin' || user.role === 'Admin' || user.email?.toLowerCase().includes('george.campbell')) ? "Admin" : (user.role || "User")),
                    phone: user.phone || "(902) 555-0199",
                    status: "Active",
                    associatedStoreId: "DC-WINAMILL"
                  };
                  localStorage.setItem('prospaces_active_tenant', JSON.stringify(activeTenant));
                  localStorage.setItem('prospaces_active_user', JSON.stringify(activeUser));
                  sessionStorage.setItem('accessed_from_crm', 'true');
                  sessionStorage.setItem('prospaces_session_active', 'true');
                } catch (e) {
                  console.error('Failed setting logistics user in localStorage:', e);
                }
              }
              window.location.href = '/logistics?from=crm';
            }}
            onBack={async () => {
              await handleLogout();
            }}
          />

          {/* Enforce temp-password change before users enter any space */}
          {showChangePassword && user && (
            <ChangePasswordDialog
              open={showChangePassword}
              onClose={() => {
                setShowChangePassword(false);
                if (session?.user) {
                  loadUserData(session.user, false);
                }
              }}
              userId={user.id}
              onLogout={handleLogout}
            />
          )}
        </>
      );
    }

    return (
      <>
        {/* Always-mounted background job processor — auto-processes pending import jobs */}
        <BackgroundJobProcessor user={user} onNavigate={setCurrentView} />
        <div className="flex flex-col h-screen overflow-hidden text-foreground" style={{ background: 'var(--gradient, var(--color-background))' }}>
          <Navigation
            user={user}
            organization={organization}
            currentView={currentView}
            onNavigate={setCurrentView}
            onLogout={handleLogout}
            isSidebarCollapsed={isSidebarCollapsed}
            onToggleSidebar={handleToggleSidebar}
          />

          <main 
            className="flex-1 overflow-auto transition-all duration-300"
            style={{ background: 'var(--gradient, var(--color-background))' }}
          >
            <OfflineIndicator />
            <PWAInstallPrompt />

            <div>
              <Suspense fallback={<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div></div>}>
              {currentView === 'main-panels' && <MainPanels user={user} organization={organization} onNavigate={setCurrentView} />}
              {currentView === 'dashboard' && <Dashboard user={user} organization={organization} onNavigate={setCurrentView} />}
              {currentView === 'ai-suggestions' && <AITaskSuggestions user={user} onNavigate={setCurrentView} />}
              {currentView === 'contacts' && (
                <Contacts
                  user={user}
                />
              )}
              {currentView === 'tasks' && <Tasks user={user} />}
              {currentView === 'bids' && <Bids user={user} />}
              {currentView === 'messages' && <PortalMessagesAdmin user={user} />}
              {currentView === 'notes' && <Notes user={user} />}
              {currentView === 'appointments' && <Appointments user={user} />}
              {currentView === 'documents' && <Documents user={user} />}
              {currentView === 'email' && <Email user={user} />}
              {currentView === 'marketing' && <Marketing user={user} accessToken={session?.access_token} />}
              {currentView === 'inventory' && <Inventory user={user} onNavigate={setCurrentView} />}
              {currentView === 'reports' && <Reports user={user} organization={organization} />}
              {currentView === 'team-dashboard' && <ManagerDashboard user={user} organization={organization} />}
              {currentView === 'users' && <Users user={user} organization={organization} onOrganizationUpdate={setOrganization} />}
              {currentView === 'tenants' && <Tenants user={user} />}
              {currentView === 'settings' && <Settings user={user} organization={organization} onUserUpdate={setUser} onOrganizationUpdate={setOrganization} />}
              {currentView === 'security' && <Security user={user} />}
              {currentView === 'audit-log' && <AuditLog user={user} />}
              {currentView === 'import-export' && <ImportExport user={user} onNavigate={setCurrentView} />}
              {currentView === 'scheduled-jobs' && <ScheduledJobs user={user} onNavigate={setCurrentView} />}
              {currentView === 'background-imports' && <BackgroundImportManager user={user} onNavigate={setCurrentView} />}
              {currentView === 'kitchen-planner' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="kitchen-planner"><Suspense fallback={<PlannerLoading />}><KitchenPlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'deck-planner' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="deck-planner"><Suspense fallback={<PlannerLoading />}><DeckPlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'garage-planner' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="garage-planner"><Suspense fallback={<PlannerLoading />}><GaragePlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'shed-planner' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="shed-planner"><Suspense fallback={<PlannerLoading />}><ShedPlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'roof-planner' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="roof-planner"><Suspense fallback={<PlannerLoading />}><RoofPlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'interior-finishing' && <DesktopOnlyPlanner><PlannerErrorBoundary onNavigate={setCurrentView} plannerKey="interior-finishing"><Suspense fallback={<PlannerLoading />}><InteriorFinishingPlanner user={user} /></Suspense></PlannerErrorBoundary></DesktopOnlyPlanner>}
              {currentView === 'portal-admin' && <PortalMessagesAdmin user={user} />}
              {currentView === 'subscription-billing' && <SubscriptionBilling user={user} />}
              {currentView === 'subscription-agreement' && <SubscriptionAgreement organization={organization} />}
              {currentView === 'about' && <About />}
              {currentView === 'admin-fix-users' && <AdminFixUsers user={user} />}
              {currentView === 'knowledge-base' && <KnowledgeBase />}
              </Suspense>
            </div>
          </main>

          {/* Password Change Dialog - Shows when user needs to change temporary password */}
          {showChangePassword && user && (
            <ChangePasswordDialog
              open={showChangePassword}
              onClose={() => {
                setShowChangePassword(false);
                if (session?.user) {
                  loadUserData(session.user, false);
                }
              }}
              userId={user.id}
              onLogout={handleLogout}
            />
          )}

          {user && (
            <DailyBriefingPopup
              user={user}
              onNavigate={setCurrentView}
              organization={organization}
              currentView={currentView}
            />
          )}
        </div>
      </>
    );
  };

  return (
    <ErrorBoundary>
      <ThemeProvider userId={user?.id} forceDark={false}>
        <Toaster />
        {renderAuthenticatedContent()}
      </ThemeProvider>
    </ErrorBoundary>
  );
}

function RouterErrorBoundary() {
  const error = useRouteError() as any;
  console.error("Router caught an error:", error);

  // If it's a dynamic import / chunk loading error, refresh the page to get the latest bundle/manifest
  const isDynamicImportError = 
    error?.message?.includes('Failed to fetch dynamically imported module') ||
    error?.message?.includes('Importing a module script failed') ||
    error?.message?.includes('chunk') ||
    error?.name === 'TypeError';

  if (isDynamicImportError) {
    const lastReload = sessionStorage.getItem('last-chunk-reload');
    const now = Date.now();
    if (!lastReload || now - parseInt(lastReload, 10) > 10000) {
      sessionStorage.setItem('last-chunk-reload', String(now));
      window.location.reload();
      return (
        <div
          className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-[#0A0F1D] text-slate-700 dark:text-slate-200"
        >
          <p className="text-sm font-medium">Updating application with latest version...</p>
        </div>
      );
    }
  }

  return <ErrorBoundaryFallback error={error} />;
}

// Router definition — Data mode pattern (parent layout + wildcard child)
const router = createBrowserRouter([
  {
    path: "/",
    Component: AppContent,
    ErrorBoundary: RouterErrorBoundary,
    children: [
      // Catch-all child so React Router never reports "no route matched"
      { path: "*", Component: () => null },
    ],
  },
]);

import { LOGO_BASE64, FAVICON_BASE64, APPLE_ICON_BASE64 } from './components/LogoBase64';
const logoAsset = LOGO_BASE64;
const faviconAsset = FAVICON_BASE64;
const appleIconAsset = APPLE_ICON_BASE64;

import { registerServiceWorker, unregisterServiceWorker } from './utils/pwa';

// Default export: RouterProvider wrapper (required by Figma Make diagnostic)
export default function App() {
  useEffect(() => {
    // Remove existing favicons
    document.querySelectorAll("link[rel*='icon'], link[rel='apple-touch-icon']").forEach(e => e.remove());
    
    // Add new dynamic favicon
    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/png';
    link.href = faviconAsset;
    document.head.appendChild(link);
    
    const appleLink = document.createElement('link');
    appleLink.rel = 'apple-touch-icon';
    appleLink.href = appleIconAsset;
    document.head.appendChild(appleLink);

    // Temporary safety: keep service workers unregistered so deployed clients
    // always load fresh JS while we stabilize guided tour onboarding behavior.
    unregisterServiceWorker().catch(() => {
      // Ignore failures; app works without SW.
    });

    // Sync Google Maps API key from saved Supabase system variables on app startup
    fetch('/api/maps-key')
      .then(r => r.json())
      .then(data => {
        if (data?.key && data.key.trim().length > 5) {
          const k = data.key.trim();
          (window as any).GOOGLE_MAPS_PLATFORM_KEY = k;
          (globalThis as any).GOOGLE_MAPS_PLATFORM_KEY = k;
          try {
            localStorage.setItem('GOOGLE_MAPS_PLATFORM_KEY', k);
            if (data.source) {
              localStorage.setItem('GOOGLE_MAPS_KEY_SOURCE', data.source);
            }
          } catch (e) {}
        }
      })
      .catch(() => {});
  }, []);

  return <RouterProvider router={router} />;
}