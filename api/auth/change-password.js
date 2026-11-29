import {
  applySecureEnvCorsAndMethodGuard,
  authenticateSecureEnvCaller,
  getSupabaseEnv,
  parseJsonBody,
} from '../_lib/secureEnvHelper.js';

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

    const { newPassword = '' } = parseJsonBody(req);
    const password = String(newPassword);
    if (!isStrongPassword(password)) {
      return res.status(400).json({
        success: false,
        error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.',
      });
    }

    const { adminClient, hasServiceRole } = getSupabaseEnv();
    if (!hasServiceRole) {
      return res.status(503).json({ success: false, error: 'Password updates are temporarily unavailable.' });
    }

    const { data: { user }, error: getUserError } = await adminClient.auth.admin.getUserById(authCtx.userId);
    if (getUserError || !user) {
      return res.status(404).json({ success: false, error: 'Could not find the signed-in user account.' });
    }

    const { error: passwordError } = await adminClient.auth.admin.updateUserById(authCtx.userId, {
      password,
      user_metadata: { ...(user.user_metadata || {}), needs_password_change: false },
    });
    if (passwordError) {
      return res.status(400).json({ success: false, error: passwordError.message });
    }

    const { data: updatedProfile, error: profileError } = await adminClient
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
