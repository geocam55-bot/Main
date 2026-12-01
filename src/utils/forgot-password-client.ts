export async function requestPasswordResetEmail(email: string): Promise<string> {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address first.');
  }

  const response = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      email: cleanEmail,
      clientOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.emailSent) {
    throw new Error(data.error || 'Failed to send password reset email.');
  }

  return data.message || `Password reset email sent to ${cleanEmail}! Check your inbox and spam folder.`;
}
