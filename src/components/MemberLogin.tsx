import { useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Alert, AlertDescription } from './ui/alert';
import {
  Building2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { Logo } from './Logo';
import { createClient, getSupabaseUrl } from '../utils/supabase/client';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { ImageWithFallback } from './figma/ImageWithFallback';
import type { User, UserRole } from '../App';
import { projectId, publicAnonKey } from '../utils/supabase/info';
import { setAppSessionToken } from '../utils/server-headers';
import { requestPasswordResetEmail } from '../utils/forgot-password-client';

const PRIMARY_ORG_UUID = '34638283-7b3d-47e2-bec8-a9e600e28c4a';

function normalizeLoginOrgId(orgId?: string | null): string {
  const trimmed = String(orgId || '').trim();
  if (!trimmed || trimmed === 'rona_atlantic' || trimmed === 'org_001' || trimmed === 'default-org' || trimmed === 'default_org') {
    return PRIMARY_ORG_UUID;
  }
  return trimmed;
}

interface MemberLoginProps {
  onLogin: (user: User, token: string, session?: any) => void;
  onBack?: () => void;
}

export function MemberLogin({ onLogin, onBack }: MemberLoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [isResetLoading, setIsResetLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [pendingUser, setPendingUser] = useState<{ user: User; token: string; session?: any } | null>(null);
  const [needsSuperAdminClaim, setNeedsSuperAdminClaim] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);

  const handleClaimSuperAdmin = async () => {
    const targetEmail = email.trim();
    const targetPass = password.trim();
    if (!targetEmail || targetPass.length < 8) {
      setError('Enter your authorized Super Admin email and choose a password of at least 8 characters.');
      return;
    }
    setIsClaiming(true);
    setError('');
    try {
      const resp = await fetch('/api/auth/claim-superadmin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: targetEmail, password: targetPass }),
      });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok || !result.success || !result.user) {
        throw new Error(result?.error || 'Could not set Super Admin password.');
      }
      if (typeof result.token === 'string' && result.token.startsWith('hs1.')) {
        setAppSessionToken(result.token);
      }
      const normOrgId = normalizeLoginOrgId(result.user.tenantId || result.user.organization_id);
      const loggedUser: User = {
        id: result.user.id,
        email: result.user.email || targetEmail,
        role: (result.user.role || 'super_admin') as UserRole,
        full_name: result.user.name || 'George Campbell',
        organization_id: normOrgId,
        organizationId: normOrgId,
      };
      localStorage.setItem('currentOrgId', normOrgId);
      localStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_session_active', 'true');
      setNeedsSuperAdminClaim(false);
      onLogin(loggedUser, result.token || 'authenticated-token', null);
    } catch (err: any) {
      setError(err?.message || 'Failed to claim Super Admin access.');
    } finally {
      setIsClaiming(false);
    }
  };

  const handlePasswordChanged = () => {
    setShowChangePassword(false);
    if (pendingUser) {
      onLogin(pendingUser.user, pendingUser.token, pendingUser.session);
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
      setShowForgotPassword(false);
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

      // If sign-in failed, try auto-confirm email fix for admin-created users
      if (activeError) {
        if (activeError.message.toLowerCase().includes('email not confirmed') ||
            activeError.message.includes('Invalid login credentials')) {
          try {
            const confirmResp = await fetch(
              `${getSupabaseUrl()}/functions/v1/make-server-8405be07/confirm-email`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${publicAnonKey}` },
                body: JSON.stringify({ email: cleanEmail }),
              }
            );
            
            if (confirmResp.ok) {
              const { data: retryData, error: retryError } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
              if (!retryError && retryData?.session && retryData?.user) {
                activeSignIn = retryData;
                activeError = null;
              }
            }
          } catch (confirmErr) {
            // Auto-confirm attempt failed – non-critical
          }
        }

        // Secondary fallback to server-side enterprise authentication
        if (activeError) {
          let serverErrorMsg = '';
          let serverNeedsClaim = false;
          try {
            const authResp = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
              credentials: 'same-origin',
              body: JSON.stringify({ email: cleanEmail, password })
            });
            const authResult = await authResp.json().catch(() => ({}));
            if (authResp.ok && authResult.found && authResult.user && !authResult.error) {
              const uRole = (authResult.user.role || 'standard_user');
              const normOrgId = normalizeLoginOrgId(authResult.user.tenantId || authResult.user.organization_id);
              const loggedUser: User = {
                id: authResult.user.id,
                email: authResult.user.email || email,
                role: uRole as UserRole,
                full_name: authResult.user.name || email.split('@')[0],
                organization_id: normOrgId,
                organizationId: normOrgId,
              };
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
              localStorage.setItem('currentOrgId', normOrgId);
              localStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
              sessionStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
              sessionStorage.setItem('prospaces_session_active', 'true');
              onLogin(loggedUser, authResult.token || appTok || 'authenticated-token', authResult.session || null);
              return;
            }
            if (authResult?.needsClaim) {
              serverNeedsClaim = true;
            }
            if (authResult?.error) {
              serverErrorMsg = authResult.error;
            }
          } catch (serverAuthErr) {
            console.debug('Secondary auth check notice:', serverAuthErr);
          }

          if (serverNeedsClaim) {
            setNeedsSuperAdminClaim(true);
            throw new Error(serverErrorMsg || 'Super Admin password is not claimed on this server yet.');
          }
          if (serverErrorMsg) {
            throw new Error(serverErrorMsg);
          }

          if (activeError.message.toLowerCase().includes('email not confirmed')) {
            throw new Error('Your email is not confirmed yet. Check your inbox for a confirmation link.');
          }
          if (activeError.message.includes('Invalid login credentials')) {
            throw new Error('Invalid email or password. Please check your credentials and try again.');
          }
          
          if (activeError.message === 'Failed to fetch') {
            throw new Error('Unable to connect to server. Please check your internet connection or verify that the Supabase project is active.');
          }

          throw new Error(activeError.message);
        }
      }

      if (!activeSignIn?.session || !activeSignIn?.user) {
        throw new Error('Invalid server response.');
      }

      // Always call /profiles/ensure first — it finds or creates the profile,
      // auto-fixes org mismatches, ID mismatches, and missing needs_password_change
      let profile: any = null;

      try {
        const serverResp = await fetch(
          `${getSupabaseUrl()}/functions/v1/make-server-8405be07/profiles/ensure`,
          {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${publicAnonKey}`,
              'X-User-Token': activeSignIn.session.access_token,
            },
          }
        );
        const serverResult = await serverResp.json();

        if (serverResp.ok && serverResult.profile) {
          profile = serverResult.profile;
        } else if (serverResp.ok && serverResult.profileId) {
          const { data: refetched } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', activeSignIn.user.id)
            .maybeSingle();
          if (refetched) profile = refetched;
        }
      } catch (ensureErr) {
        // Server-side profile ensure failed – falling back to client-side fetch
      }

      // Fallback: fetch profile client-side by ID, then by email, then server session-profile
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

      // If profile is still not found, construct a safe default profile rather than throwing an error
      if (!profile) {
        const normEmail = (activeSignIn.user.email || email).toLowerCase().trim();
        const defaultRole = (normEmail === 'george.campbell@prospaces.com' || normEmail === 'superadmin@prospaces.com' || normEmail === 'geocam55@gmail.com')
          ? 'super_admin'
          : (activeSignIn.user.user_metadata?.role || 'standard_user');

        profile = {
          id: activeSignIn.user.id,
          email: activeSignIn.user.email || email,
          name: activeSignIn.user.user_metadata?.name || activeSignIn.user.user_metadata?.full_name || email.split('@')[0],
          role: defaultRole,
          organization_id: activeSignIn.user.user_metadata?.organization_id || PRIMARY_ORG_UUID,
        };
      }

      // Check if user needs to change password only if temp_password is set
      if (profile.needs_password_change && profile.temp_password) {
        const user: User = {
          id: activeSignIn.user.id,
          email: activeSignIn.user.email || email,
          role: (profile.role as UserRole) || 'standard_user',
          full_name: profile.name || 'User',
          organization_id: profile.organization_id,
          organizationId: profile.organization_id,
        };
        setPendingUser({ user, token: activeSignIn.session.access_token, session: activeSignIn.session });
        setShowChangePassword(true);
        setIsLoading(false);
        return;
      } else if (profile.needs_password_change) {
        // Auto-clear stale needs_password_change flag since user successfully signed in with password
        try {
          await supabase
            .from('profiles')
            .update({ needs_password_change: false, temp_password: null })
            .eq('id', profile.id);
        } catch {}
      }

      // Load avatar — use profile.avatar_url directly (user_preferences table may not exist)
      let avatarUrl = profile.avatar_url;

      const normSignedInEmail = (activeSignIn.user.email || email).trim().toLowerCase();
      const isKnownSuperAdminEmail =
        normSignedInEmail === 'george.campbell@prospaces.com' ||
        normSignedInEmail === 'superadmin@prospaces.com' ||
        normSignedInEmail === 'geocam55@gmail.com';
      const resolvedMemberRole = (
        isKnownSuperAdminEmail &&
        (!profile.role || profile.role === 'admin' || profile.role === 'standard_user')
      )
        ? 'super_admin'
        : (profile.role || 'standard_user');

      const user: User = {
        id: activeSignIn.user.id,
        email: activeSignIn.user.email || email,
        role: resolvedMemberRole as UserRole,
        full_name: profile.name || 'User',
        avatar_url: avatarUrl,
        organization_id: profile.organization_id,
        organizationId: profile.organization_id,
      };

      // Update last_login timestamp in profiles
      try {
        await supabase
          .from('profiles')
          .update({ last_login: new Date().toISOString(), status: 'active' })
          .eq('id', activeSignIn.user.id);
      } catch (lastLoginErr) {
        // Failed to update last_login – non-critical
      }

      localStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_keep_logged_in', keepLoggedIn ? 'true' : 'false');
      sessionStorage.setItem('prospaces_session_active', 'true');

      onLogin(user, activeSignIn.session.access_token, activeSignIn.session);
    } catch (err: any) {
      setError(err.message || 'Sign in failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#0A0F1D]">
      {/* Left Panel - Branding / Image */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden">
        <ImageWithFallback
          src="https://images.unsplash.com/photo-1765277789186-04b71a9afd40?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHwxfHxob21lJTIwcmVub3ZhdGlvbiUyMGNvbnN0cnVjdGlvbiUyMG1vZGVybiUyMGludGVyaW9yfGVufDF8fHx8MTc3MTU4OTE2Mnww&ixlib=rb-4.1.0&q=80&w=1080&utm_source=figma&utm_medium=referral"
          alt="Home renovation construction"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900/80 via-blue-900/70 to-indigo-900/80" />
        <div className="relative z-10 flex flex-col justify-between p-12 text-white">
          <div />

          <div className="space-y-6">
            <h2 className="text-4xl font-bold leading-tight tracking-tight">
              Welcome back,<br />
              <span className="text-blue-300">team member.</span>
            </h2>
            <p className="text-lg text-white/70 max-w-md leading-relaxed">
              Access your CRM dashboard, manage contacts, track bids, and collaborate with your team — all in one place.
            </p>
            <div className="flex items-center gap-6 pt-2">
              <div className="flex items-center gap-2 text-sm text-white/60">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>Secure access</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-white/60">
                <Lock className="h-4 w-4 text-blue-400" />
                <span>Encrypted</span>
              </div>
            </div>
          </div>

          <p className="text-xs text-white/40">
            &copy; {new Date().getFullYear()} ProSpaces CRM. All rights reserved.
          </p>
        </div>
      </div>

      {/* Right Panel - Login Form */}
      <div className="flex-1 flex items-center justify-center bg-[#0A0F1D] text-slate-100 px-6 py-12 sm:px-12">
        <div className="w-full max-w-md space-y-8">
          {/* Header */}
          <div className="text-center">
            {onBack && (
              <div className="flex justify-center mb-6">
                <button
                  onClick={onBack}
                  className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white transition-colors group"
                >
                  <ArrowLeft className="h-4 w-4 group-hover:-translate-x-0.5 transition-transform" />
                  Back to home
                </button>
              </div>
            )}

            {/* Logo at the top of the sign in content area */}
            <div className="flex justify-center mb-6">
              <Logo size="md" />
            </div>

            <h1 className="text-3xl font-bold text-white tracking-tight">
              Members Sign In
            </h1>
            <p className="mt-2 text-slate-400">
              Enter your credentials to access your workspace.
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
              <Label htmlFor="member-email" className="text-sm font-medium text-slate-300">
                Email address
              </Label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  id="member-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                    setSuccessMessage('');
                    setNeedsSuperAdminClaim(false);
                  }}
                  required
                  className="pl-10 h-12 rounded-xl border-slate-700 bg-slate-900 text-white placeholder:text-slate-500 focus:border-blue-500 focus:ring-blue-500/20 text-base"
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
                    className="underline font-medium text-blue-400 hover:text-blue-300 shrink-0"
                  >
                    Use campbell@
                  </button>
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="member-password" className="text-sm font-medium text-slate-300">
                  Password
                </Label>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={isResetLoading}
                  className="text-sm font-medium text-blue-400 hover:text-blue-300 transition-colors disabled:opacity-50"
                >
                  {isResetLoading ? 'Sending...' : 'Forgot password?'}
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  id="member-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError('');
                    setNeedsSuperAdminClaim(false);
                  }}
                  required
                  className="pl-10 pr-12 h-12 rounded-xl border-slate-700 bg-slate-900 text-white placeholder:text-slate-500 focus:border-blue-500 focus:ring-blue-500/20 text-base"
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
              <label htmlFor="member-keep-logged-in" className="flex items-center gap-2 cursor-pointer text-sm text-slate-300 select-none">
                <input
                  id="member-keep-logged-in"
                  type="checkbox"
                  checked={keepLoggedIn}
                  onChange={(e) => setKeepLoggedIn(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-blue-500 cursor-pointer"
                />
                <span className="font-medium text-xs sm:text-sm">Keep me logged in</span>
              </label>
            </div>

            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 space-y-2">
                <p className="text-sm text-red-300">{error}</p>
                {needsSuperAdminClaim && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isClaiming}
                    onClick={handleClaimSuperAdmin}
                    className="w-full bg-amber-600 hover:bg-amber-500 text-white"
                  >
                    {isClaiming ? 'Setting Super Admin Password...' : 'Set This Password as Super Admin & Sign In'}
                  </Button>
                )}
              </div>
            )}

            <Button
              type="submit"
              disabled={isLoading}
              className="w-full h-12 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-medium text-base shadow-lg shadow-blue-500/20 hover:shadow-blue-500/30 transition-all duration-200"
            >
              {isLoading ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Signing in...
                </span>
              ) : (
                'Sign In'
              )}
            </Button>
          </form>

          {/* Footer Links */}
          <div className="pt-4 text-center space-y-3">
            <p className="text-sm text-slate-400">
              Need desktop design tools?{' '}
              <a href="/project-wizards.html" className="font-medium text-blue-400 hover:text-blue-300 transition-colors">
                Open Project Wizards
              </a>
              {' · '}
              <a href="/marketing.html" className="font-medium text-rose-400 hover:text-rose-300 transition-colors">
                Open Marketing Space
              </a>
              {' · '}
              <a href="/insights.html" className="font-medium text-indigo-400 hover:text-indigo-300 transition-colors">
                Open Insights Space
              </a>
            </p>
            <div className="flex items-center gap-4 justify-center text-xs text-slate-400">
              <a href="?view=privacy-policy" className="hover:text-slate-200 transition-colors">
                Privacy Policy
              </a>
              <span className="text-slate-700">|</span>
              <a href="?view=terms-of-service" className="hover:text-slate-200 transition-colors">
                Terms of Service
              </a>
            </div>
            <p className="text-xs text-slate-500 lg:hidden">
              &copy; {new Date().getFullYear()} ProSpaces CRM
            </p>
          </div>
        </div>
      </div>

      {/* Change Password Dialog */}
      {showChangePassword && pendingUser && (
        <ChangePasswordDialog
          open={showChangePassword}
          onClose={handlePasswordChanged}
          userId={pendingUser.user.id}
          onLogout={async () => {
            setShowChangePassword(false);
            setPendingUser(null);
            try {
              setAppSessionToken(null);
              await fetch('/api/auth/logout', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
              });
            } catch {}
            try {
              const sb = createClient();
              await sb.auth.signOut();
            } catch {}
          }}
        />
      )}
    </div>
  );
}