import {
  applySecureEnvCorsAndMethodGuard,
  authenticateSecureEnvCaller,
  getSupabaseEnv,
  parseJsonBody,
} from '../_lib/secureEnvHelper.js';
import { createClient } from '@supabase/supabase-js';

function isStrongPassword(password) {
  return password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[!@#$%^&*(),.?":{}|<>]/.test(password);
}

export default async function handler(req, res) {
  if (!applySecureEnvCorsAndMethodGuard(req, res, ['POST', 'OPTIONS'])) return;

  try {
    const authCtx = await authenticateSecureEnvCaller(req);
    if (authCtx.error) {
      return res.status(authCtx.status).json({ success: false, error: authCtx.error });
    }

    const { currentPassword = '', newPassword = '' } = parseJsonBody(req);
    if (!currentPassword) {
      return res.status(400).json({ success: false, error: 'Your current password is required.' });
    }
    const password = String(newPassword);
    if (!isStrongPassword(password)) {
      return res.status(400).json({
        success: false,
        error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.',
      });
    }

    const { supabaseUrl, publicAnonKey } = getSupabaseEnv();
    const authClient = createClient(supabaseUrl, publicAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: signInData, error: signInError } = await authClient.auth.signInWithPassword({
      email: authCtx.userEmail,
      password: String(currentPassword),
    });
    if (signInError || signInData.user?.id !== authCtx.userId || !signInData.user) {
      return res.status(401).json({ success: false, error: 'Current password is incorrect.' });
    }

    const { error: passwordError } = await authClient.auth.updateUser({
      password,
      data: { ...(signInData.user.user_metadata || {}), needs_password_change: false },
    });
    if (passwordError) {
      return res.status(400).json({ success: false, error: passwordError.message });
    }

    const profileClient = authCtx.adminClient || getSupabaseEnv().adminClient || authClient;
    const { data: updatedProfile, error: profileError } = await profileClient
      .from('profiles')
      .update({
        needs_password_change: false,
        temp_password: null,
        temp_password_created_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authCtx.userId)
      .select('id')
      .maybeSingle();

    return res.status(200).json({
      success: true,
      profileUpdated: !profileError && Boolean(updatedProfile),
      warning: profileError?.message || (!updatedProfile ? 'Profile record not found.' : undefined),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Password change failed.',
    });
  }
}
