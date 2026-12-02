import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Alert, AlertDescription } from './ui/alert';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { getServerHeaders } from '../utils/server-headers';
import { toast } from 'sonner@2.0.3';

interface ChangePasswordDialogProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  isRequired?: boolean;
  onLogout?: () => void;
}

export function ChangePasswordDialog({ open, onClose, isRequired = true, onLogout }: ChangePasswordDialogProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [error, setError] = useState('');

  const closeDialog = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
    onClose();
  };

  // ChangePasswordDialog rendered

  const validatePassword = (pwd: string): string | null => {
    if (pwd.length < 8) {
      return 'Password must be at least 8 characters long';
    }
    if (!/[A-Z]/.test(pwd)) {
      return 'Password must contain at least one uppercase letter';
    }
    if (!/[a-z]/.test(pwd)) {
      return 'Password must contain at least one lowercase letter';
    }
    if (!/[0-9]/.test(pwd)) {
      return 'Password must contain at least one number';
    }
    if (!/[!@#$%^&*(),.?":{}|<>]/.test(pwd)) {
      return 'Password must contain at least one special character';
    }
    return null;
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // Validate passwords match
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    // Validate password strength
    const validationError = validatePassword(newPassword);
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsChanging(true);

    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: await getServerHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to change password');
      }

      if (!result.profileUpdated) {
        toast.error('Your password changed, but your temporary-password status could not be cleared. Please contact support.');
      } else {
        toast.success('Password changed successfully!');
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
    } catch (err: any) {
      // Password change error
      setError(err.message || 'Failed to change password');
      toast.error('Failed to change password');
    } finally {
      setIsChanging(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && closeDialog()}>
      <DialogContent
        className="sm:max-w-md bg-background"
        onInteractOutside={(e) => isRequired && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>🔐 Change Your Password</DialogTitle>
          <DialogDescription>
            {isRequired
              ? 'You are using a temporary password. Please create a new secure password to continue.'
              : 'Choose a new secure password for your account.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleChangePassword} className="space-y-4">
          <Alert className="bg-yellow-50 border-yellow-300">
            <AlertCircle className="h-4 w-4 text-yellow-600" />
            <AlertDescription className="text-yellow-900 text-sm">
              Your password must be at least 8 characters and include uppercase, lowercase, numbers, and special characters.
            </AlertDescription>
          </Alert>

          {error && (
            <Alert className="bg-red-50 border-red-300">
              <AlertCircle className="h-4 w-4 text-red-600" />
              <AlertDescription className="text-red-900 text-sm">
                {error}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="current-password">Current Password</Label>
            <Input
              id="current-password"
              type={showPassword ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter your current password"
              required
              autoComplete="current-password"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="new-password">New Password</Label>
            <div className="relative">
              <Input
                id="new-password"
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                required
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirm Password</Label>
            <Input
              id="confirm-password"
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              required
            />
          </div>

          <div className="flex flex-col gap-2 pt-4">
            <div className="flex gap-3">
              {!isRequired && (
                <Button type="button" variant="outline" onClick={closeDialog} className="flex-1">
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                disabled={isChanging || !currentPassword || !newPassword || !confirmPassword}
                className="flex-1"
              >
                {isChanging ? 'Changing Password...' : 'Change Password'}
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={async () => {
                if (onLogout) {
                  await onLogout();
                } else {
                  try {
                    const { clearAppSessionToken } = await import('../utils/server-headers');
                    clearAppSessionToken();
                  } catch {}
                  try {
                    await fetch('/api/auth/logout', {
                      method: 'POST',
                      credentials: 'same-origin',
                      headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    });
                  } catch {}
                  try {
                    const { createClient } = await import('../utils/supabase/client');
                    const supabase = createClient();
                    await supabase.auth.signOut();
                  } catch {}
                  try {
                    sessionStorage.clear();
                    localStorage.removeItem('prospaces_session_active');
                    localStorage.removeItem('prospaces_cached_user');
                    localStorage.removeItem('prospaces_cached_organization');
                  } catch {}
                  window.location.href = '/?view=member-login';
                }
              }}
              className="text-xs text-muted-foreground hover:text-foreground w-full"
            >
              Sign out & return to login
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}