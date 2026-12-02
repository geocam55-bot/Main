import React, { useState, useEffect } from 'react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  TrendingUp,
  ShieldCheck,
  BarChart3,
  Target,
  Zap,
  Globe,
  Building2,
} from 'lucide-react';
import { createClient, getSupabaseUrl } from '../../utils/supabase/client';
import { publicAnonKey } from '../../utils/supabase/info';
import { ChangePasswordDialog } from '../ChangePasswordDialog';
import { canAccessSpace, initializePermissions, getNormalizedRole } from '../../utils/permissions';
import { setAppSessionToken } from '../../utils/server-headers';
import { requestPasswordResetEmail } from '../../utils/forgot-password-client';
import type { User, UserRole } from '../../App';

const PRIMARY_ORG_UUID = '34638283-7b3d-47e2-bec8-a9e600e28c4a';

function normalizeLoginOrgId(orgId?: string | null): string {
  const trimmed = String(orgId || '').trim();
  if (!trimmed || trimmed === 'rona_atlantic' || trimmed === 'org_001' || trimmed === 'default-org' || trimmed === 'default_org') {
    return PRIMARY_ORG_UUID;
  }
  return trimmed;
}

type LoginDestination = 'marketing' | 'crm';

interface MarketingLoginProps {
  onLogin: (user: User, token: string) => void;
}

export function MarketingLogin({ onLogin }: MarketingLoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isResetLoading, setIsResetLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [pendingUser, setPendingUser] = useState<{ user: User; token: string } | null>(null);
  const [destination, setDestination] = useState<LoginDestination>('marketing');

  const handlePasswordChanged = () => {
    setShowChangePassword(false);
    if (pendingUser) {
      onLogin(pendingUser.user, pendingUser.token);
      setPendingUser(null);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) {
      setError('Please enter your email address first.');
      return;
    }
    setIsResetLoading(true);
    setError('');
    setSuccessMessage('');
    try {
      const msg = await requestPasswordResetEmail(email);
      setSuccessMessage(msg);
    } catch (err: any) {
      setError(`Failed to send reset email: ${err.message}`);
    } finally {
      setIsResetLoading(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    setIsLoading(true);

    try {
      const supabase = createClient();
      const cleanEmail = email.trim();

      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      let activeSignIn = signInData;
      let activeError = signInError;

      if (activeError) {
        if (
          activeError.message.toLowerCase().includes('email not confirmed') ||
          activeError.message.includes('Invalid login credentials')
        ) {
          try {
            const confirmResp = await fetch(
              `${getSupabaseUrl()}/functions/v1/make-server-8405be07/confirm-email`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${publicAnonKey}`,
                },
                body: JSON.stringify({ email: cleanEmail }),
              }
            );
            if (confirmResp.ok) {
              const { data: retryData, error: retryError } =
                await supabase.auth.signInWithPassword({ email: cleanEmail, password });
              if (!retryError && retryData?.session && retryData?.user) {
                activeSignIn = retryData;
                activeError = null;
              }
            }
          } catch {
            // non-critical
          }
        }

        if (activeError) {
          let serverErrorMsg = '';
          try {
            const authResp = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
              credentials: 'same-origin',
              body: JSON.stringify({ email: cleanEmail, password }),
            });
            const authResult = await authResp.json().catch(() => ({}));
            if (authResp.ok && authResult.found && authResult.user && !authResult.error) {
              const normOrgId = normalizeLoginOrgId(authResult.user.tenantId || authResult.user.organization_id);
              const uRole = getNormalizedRole(authResult.user.role || 'standard_user', authResult.user.email || email);
              localStorage.setItem('currentOrgId', normOrgId);
              await initializePermissions(uRole);
              if (destination === 'marketing' && !canAccessSpace('marketing', uRole, 'view')) {
                throw new Error('You do not have access to Marketing Space. Contact your administrator.');
              }
              if (authResult.session?.access_token && authResult.session?.refresh_token) {
                try {
                  await supabase.auth.setSession({
                    access_token: authResult.session.access_token,
                    refresh_token: authResult.session.refresh_token,
                  });
                } catch {}
              }
              const appTok = authResult.appToken || (typeof authResult.token === 'string' && authResult.token.startsWith('hs1.') ? authResult.token : null);
              if (appTok) {
                setAppSessionToken(appTok);
              }
              const loggedUser: User = {
                id: authResult.user.id,
                email: authResult.user.email || email,
                role: uRole,
                full_name: authResult.user.name || email.split('@')[0],
                avatar_url: authResult.user.avatar_url,
                organization_id: normOrgId,
                organizationId: normOrgId,
              };
              const safeCached = { ...loggedUser, name: loggedUser.full_name };
              localStorage.setItem('prospaces_cached_user', JSON.stringify(loggedUser));
              localStorage.setItem('prospaces_active_user', JSON.stringify(safeCached));
              localStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
              sessionStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
              sessionStorage.setItem('prospaces_session_active', 'true');
              if (destination === 'crm') {
                window.location.href = '/';
                return;
              }
              onLogin(loggedUser, authResult.token || appTok || 'authenticated-token');
              return;
            }
            if (authResult?.error) {
              serverErrorMsg = authResult.error;
            }
          } catch (serverAuthErr: any) {
            if (serverAuthErr?.message?.includes('do not have access')) {
              throw serverAuthErr;
            }
          }

          if (serverErrorMsg) {
            throw new Error(serverErrorMsg);
          }
          if (activeError.message.toLowerCase().includes('email not confirmed')) {
            throw new Error('Your email is not confirmed yet. Check your inbox.');
          }
          if (activeError.message.includes('Invalid login credentials')) {
            throw new Error('Invalid email or password.');
          }
          if (activeError.message === 'Failed to fetch') {
            throw new Error('Unable to connect to server.');
          }
          throw new Error(activeError.message);
        }
      }

      if (!activeSignIn?.session || !activeSignIn?.user) {
        throw new Error('Invalid server response.');
      }

      // Fetch profile with multi-tier fallback (ensure -> id -> email -> session-profile)
      let profile: any = null;
      try {
        const serverResp = await fetch(
          `${getSupabaseUrl()}/functions/v1/make-server-8405be07/profiles/ensure`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${publicAnonKey}`,
              'X-User-Token': activeSignIn.session.access_token,
            },
          }
        );
        const serverResult = await serverResp.json();
        if (serverResp.ok && serverResult.profile) {
          profile = serverResult.profile;
        }
      } catch {
        // fallback below
      }

      if (!profile) {
        const { data: byId } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', activeSignIn.user.id)
          .maybeSingle();
        if (byId) {
          profile = byId;
        } else if (activeSignIn.user.email) {
          const { data: byEmail } = await supabase
            .from('profiles')
            .select('*')
            .ilike('email', activeSignIn.user.email.trim())
            .limit(1)
            .maybeSingle();
          if (byEmail) {
            profile = { ...byEmail, id: activeSignIn.user.id };
          }
        }
      }

      if (!profile) {
        try {
          const spResp = await fetch('/api/auth/session-profile', {
            method: 'GET',
            headers: {
              'X-User-Token': activeSignIn.session.access_token,
              'X-Requested-With': 'XMLHttpRequest',
            },
            credentials: 'same-origin',
          });
          if (spResp.ok) {
            const spData = await spResp.json().catch(() => ({}));
            if (spData?.success && spData?.user) {
              profile = {
                id: spData.user.id || activeSignIn.user.id,
                email: spData.user.email || activeSignIn.user.email,
                name: spData.user.full_name || spData.user.name,
                role: spData.user.role,
                avatar_url: spData.user.avatar_url,
                organization_id: spData.user.organization_id || spData.user.organizationId,
              };
            }
          }
        } catch {}
      }

      if (!profile) {
        profile = {
          id: activeSignIn.user.id,
          email: activeSignIn.user.email || email,
          name: activeSignIn.user.user_metadata?.name || activeSignIn.user.user_metadata?.full_name || email.split('@')[0],
          role: activeSignIn.user.user_metadata?.role || 'standard_user',
          organization_id: activeSignIn.user.user_metadata?.organization_id || PRIMARY_ORG_UUID,
        };
      }

      const normOrgId = normalizeLoginOrgId(profile.organization_id);
      const normalizedRole = getNormalizedRole(profile.role, activeSignIn.user.email || email);

      // Role check for Marketing Space
      localStorage.setItem('currentOrgId', normOrgId);
      await initializePermissions(normalizedRole);
      if (destination === 'marketing' && !canAccessSpace('marketing', normalizedRole, 'view')) {
        throw new Error('You do not have access to Marketing Space. Contact your administrator.');
      }

      const user: User = {
        id: activeSignIn.user.id,
        email: activeSignIn.user.email || email,
        role: normalizedRole,
        full_name: profile.name || 'User',
        avatar_url: profile.avatar_url,
        organization_id: normOrgId,
        organizationId: normOrgId,
      };

      // Force password change only if temp_password is set
      if (profile.needs_password_change && profile.temp_password) {
        setPendingUser({ user, token: activeSignIn.session.access_token });
        setShowChangePassword(true);
        setIsLoading(false);
        return;
      } else if (profile.needs_password_change) {
        try {
          await supabase
            .from('profiles')
            .update({ needs_password_change: false, temp_password: null })
            .eq('id', activeSignIn.user.id);
        } catch {}
      }

      // Update last_login
      try {
        await (supabase.from('profiles') as any)
          .update({ last_login: new Date().toISOString(), status: 'active' })
          .eq('id', activeSignIn.user.id);
      } catch {
        // non-critical
      }

      try {
        localStorage.setItem('prospaces_cached_user', JSON.stringify(user));
        localStorage.setItem('prospaces_active_user', JSON.stringify({ ...user, name: user.full_name }));
      } catch {}

      localStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_session_active', 'true');

      // Route to destination
      if (destination === 'crm') {
        window.location.href = '/';
        return;
      }

      onLogin(user, activeSignIn.session.access_token);
    } catch (err: any) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const featureIcons = [
    { icon: BarChart3, label: 'Campaigns', color: 'text-rose-400' },
    { icon: Target, label: 'Lead Scoring', color: 'text-amber-400' },
    { icon: Zap, label: 'Journeys', color: 'text-cyan-400' },
    { icon: Globe, label: 'Landing Pages', color: 'text-emerald-400' },
    { icon: TrendingUp, label: 'Analytics', color: 'text-violet-400' },
  ];

  return (
    <div className="min-h-screen flex bg-[#0A0F1D]">
      {/* ── Left Panel — Hero ── */}
      <div className="hidden lg:flex lg:w-[55%] relative overflow-hidden bg-gradient-to-br from-slate-900 via-rose-950 to-slate-900">
        {/* Grid pattern */}
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,.3) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.3) 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }}
        />

        {/* Glowing orbs */}
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-rose-500/20 rounded-full blur-[120px]" />
        <div className="absolute bottom-0 right-0 w-[500px] h-[500px] bg-orange-500/15 rounded-full blur-[150px]" />
        <div className="absolute top-1/2 left-1/3 w-64 h-64 bg-pink-500/10 rounded-full blur-[100px]" />

        <div className="relative z-10 flex flex-col justify-between p-14 text-white w-full">
          {/* Brand */}
          <div>
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-rose-500 to-orange-600 flex items-center justify-center shadow-lg shadow-rose-500/30">
                <TrendingUp className="h-6 w-6 text-white" />
              </div>
              <div>
                <span className="text-2xl font-bold tracking-tight">Marketing Space</span>
                <span className="block text-xs text-rose-300/80 font-medium tracking-wide uppercase">
                  by ProSpaces
                </span>
              </div>
            </div>
          </div>

          {/* Hero text */}
          <div className="space-y-10">
            <div className="space-y-4">
              <h2 className="text-5xl font-extrabold leading-[1.1] tracking-tight">
                Engage. Convert.
                <br />
                <span className="bg-gradient-to-r from-rose-400 via-orange-400 to-amber-400 bg-clip-text text-transparent">
                  Grow your pipeline.
                </span>
              </h2>
              <p className="text-lg text-white/60 max-w-lg leading-relaxed">
                Campaign automation, lead scoring, customer journeys, landing pages, and referral
                programs — all in one marketing command center.
              </p>
            </div>

            {/* Feature cards */}
            <div className="flex gap-4">
              {featureIcons.map(({ icon: Icon, label, color }) => (
                <div
                  key={label}
                  className="flex flex-col items-center gap-2 rounded-2xl bg-white/[0.06] backdrop-blur-sm border border-white/[0.08] px-5 py-4 hover:bg-white/[0.1] transition-colors"
                >
                  <Icon className={`h-8 w-8 ${color}`} />
                  <span className="text-xs text-white/50 font-medium whitespace-nowrap">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2 text-sm text-white/40">
              <ShieldCheck className="h-4 w-4 text-emerald-400/70" />
              <span>Secure access</span>
            </div>
            <div className="flex items-center gap-2 text-sm text-white/40">
              <Lock className="h-4 w-4 text-rose-400/70" />
              <span>Encrypted</span>
            </div>
            <span className="text-xs text-white/25 ml-auto">
              &copy; {new Date().getFullYear()} ProSpaces CRM
            </span>
          </div>
        </div>
      </div>

      {/* ── Right Panel — Login ── */}
      <div className="flex-1 flex items-center justify-center px-6 py-12 sm:px-12 bg-[#0A0F1D] text-slate-100 relative">
        {/* Back to landing */}
        <a
          href="/"
          className="absolute top-6 left-6 inline-flex items-center gap-2 text-sm font-medium text-slate-400 hover:text-white transition-colors group"
        >
          <ArrowLeft className="h-4 w-4 group-hover:-translate-x-0.5 transition-transform" />
          Back to home
        </a>

        <div className="w-full max-w-md space-y-8">
          {/* Mobile branding */}
          <div className="lg:hidden flex items-center justify-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-rose-500 to-orange-600 flex items-center justify-center">
              <TrendingUp className="h-5 w-5 text-white" />
            </div>
            <span className="text-xl font-bold text-white tracking-tight">
              Marketing Space
            </span>
          </div>

          {/* Destination Switcher */}
          <div className="flex rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1">
            <button
              type="button"
              onClick={() => setDestination('marketing')}
              className={`flex-1 flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all duration-200 ${
                destination === 'marketing'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="h-4 w-4" />
              Marketing Space
            </button>
            <button
              type="button"
              onClick={() => setDestination('crm')}
              className={`flex-1 flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all duration-200 ${
                destination === 'crm'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Building2 className="h-4 w-4" />
              ProSpaces CRM
            </button>
          </div>

          {/* Header */}
          <div className="text-center lg:text-left">
            <h1 className="text-3xl font-bold text-white tracking-tight">Welcome back</h1>
            <p className="mt-2 text-slate-400">
              {destination === 'marketing'
                ? 'Sign in to Marketing Space.'
                : 'Sign in to access the full ProSpaces CRM.'}
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSignIn} className="space-y-5">
            {successMessage && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3">
                <p className="text-sm text-emerald-300">{successMessage}</p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="mkt-email" className="text-sm font-medium text-slate-300">
                Email address
              </Label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  id="mkt-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                    setSuccessMessage('');
                  }}
                  required
                  className="pl-10 h-12 rounded-xl border-slate-700 bg-slate-900 focus:border-rose-500 focus:ring-rose-500/20 text-base text-white placeholder:text-slate-500"
                />
              </div>
              {/camapbell@/i.test(email) && (
                <p className="text-xs text-amber-300 flex items-center justify-between gap-2 pt-0.5">
                  <span>Notice: &ldquo;camapbell&rdquo; looks misspelled.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(email.replace(/camapbell@/gi, 'campbell@'));
                      setError('');
                    }}
                    className="underline font-medium text-rose-400 hover:text-rose-300 shrink-0"
                  >
                    Use campbell@
                  </button>
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="mkt-password" className="text-sm font-medium text-slate-300">
                  Password
                </Label>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={isResetLoading}
                  className="text-sm font-medium text-rose-400 hover:text-rose-300 transition-colors disabled:opacity-50"
                >
                  {isResetLoading ? 'Sending...' : 'Forgot password?'}
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  id="mkt-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError('');
                  }}
                  required
                  className="pl-10 pr-12 h-12 rounded-xl border-slate-700 bg-slate-900 focus:border-rose-500 focus:ring-rose-500/20 text-base text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition-colors"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label htmlFor="mkt-keep-logged-in" className="flex items-center gap-2 cursor-pointer text-sm text-slate-300 select-none">
                <input
                  id="mkt-keep-logged-in"
                  type="checkbox"
                  checked={keepLoggedIn}
                  onChange={(e) => setKeepLoggedIn(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-rose-500 focus:ring-rose-500 cursor-pointer"
                />
                <span className="font-medium text-xs sm:text-sm">Keep me logged in</span>
              </label>
            </div>

            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3">
                <p className="text-sm text-red-300">{error}</p>
              </div>
            )}

            <Button
              type="submit"
              disabled={isLoading}
              className={`w-full h-12 rounded-xl text-white font-medium text-base shadow-lg transition-all duration-200 ${
                destination === 'marketing'
                  ? 'bg-gradient-to-r from-rose-600 to-orange-600 hover:from-rose-500 hover:to-orange-500 shadow-rose-500/25 hover:shadow-rose-500/40'
                  : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-blue-500/25 hover:shadow-blue-500/40'
              }`}
            >
              {isLoading ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Signing in...
                </span>
              ) : destination === 'marketing' ? (
                'Sign In to Marketing Space'
              ) : (
                'Sign In to ProSpaces CRM'
              )}
            </Button>
          </form>

          {/* Footer */}
          <div className="pt-4 text-center space-y-3">
            <div className="flex items-center gap-4 justify-center text-xs text-slate-400">
              <a href="/?view=privacy-policy" className="hover:text-slate-200 transition-colors">
                Privacy Policy
              </a>
              <span className="text-slate-700">|</span>
              <a href="/?view=terms-of-service" className="hover:text-slate-200 transition-colors">
                Terms of Service
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Change Password Dialog */}
      {showChangePassword && pendingUser && (
        <ChangePasswordDialog
          open={showChangePassword}
          onClose={handlePasswordChanged}
          userId={pendingUser.user.id}
        />
      )}
    </div>
  );
}
