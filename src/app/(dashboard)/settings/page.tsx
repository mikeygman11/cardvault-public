'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { User, AlertTriangle } from 'lucide-react';
import Card from '@/components/ui/Card';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import Connections from '@/components/settings/Connections';
import SetupChecklist from '@/components/settings/SetupChecklist';

const profileSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email'),
});

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(6, 'At least 6 characters'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type ProfileFormValues = z.infer<typeof profileSchema>;
type PasswordFormValues = z.infer<typeof passwordSchema>;

export default function SettingsPage() {
  const { data: session } = useSession();
  const [profileSuccess, setProfileSuccess] = useState('');
  const [profileError, setProfileError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const profileForm = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: session?.user?.name ?? '',
      email: session?.user?.email ?? '',
    },
  });

  // The session loads after first render: fill the form once it's here (unless already edited).
  useEffect(() => {
    if (session?.user && !profileForm.formState.isDirty) {
      profileForm.reset({ name: session.user.name ?? '', email: session.user.email ?? '' });
    }
  }, [session?.user?.name, session?.user?.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const passwordForm = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
  });

  const handleProfileSave = async (data: ProfileFormValues) => {
    setProfileError('');
    setProfileSuccess('');
    try {
      const res = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: data.name, email: data.email }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error ?? 'Failed to update profile');
      }
      setProfileSuccess('Profile updated successfully');
      setTimeout(() => setProfileSuccess(''), 3000);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handlePasswordChange = async (data: PasswordFormValues) => {
    setPasswordError('');
    setPasswordSuccess('');
    try {
      const res = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: data.currentPassword,
          newPassword: data.newPassword,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error ?? 'Failed to change password');
      }
      setPasswordSuccess('Password changed successfully');
      passwordForm.reset();
      setTimeout(() => setPasswordSuccess(''), 3000);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Password change failed');
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <Connections />
      <SetupChecklist />

      {/* Profile */}
      <Card title="Profile" titleAction={<User size={16} className="text-slate-600" />}>
        <form onSubmit={profileForm.handleSubmit(handleProfileSave)} className="space-y-4">
          <Input
            label="Display Name"
            error={profileForm.formState.errors.name?.message}
            defaultValue={session?.user?.name ?? ''}
            {...profileForm.register('name')}
          />
          <Input
            label="Email Address"
            type="email"
            error={profileForm.formState.errors.email?.message}
            defaultValue={session?.user?.email ?? ''}
            {...profileForm.register('email')}
          />
          {profileSuccess && (
            <p className="text-sm text-emerald-700">{profileSuccess}</p>
          )}
          {profileError && (
            <p className="text-sm text-red-700">{profileError}</p>
          )}
          <Button type="submit" loading={profileForm.formState.isSubmitting}>
            Save Profile
          </Button>
        </form>
      </Card>

      {/* Password */}
      <Card title="Change Password">
        <form onSubmit={passwordForm.handleSubmit(handlePasswordChange)} className="space-y-4">
          <Input
            label="Current Password"
            type="password"
            placeholder="••••••••"
            error={passwordForm.formState.errors.currentPassword?.message}
            {...passwordForm.register('currentPassword')}
          />
          <Input
            label="New Password"
            type="password"
            placeholder="••••••••"
            hint="At least 6 characters"
            error={passwordForm.formState.errors.newPassword?.message}
            {...passwordForm.register('newPassword')}
          />
          <Input
            label="Confirm New Password"
            type="password"
            placeholder="••••••••"
            error={passwordForm.formState.errors.confirmPassword?.message}
            {...passwordForm.register('confirmPassword')}
          />
          {passwordSuccess && (
            <p className="text-sm text-emerald-700">{passwordSuccess}</p>
          )}
          {passwordError && (
            <p className="text-sm text-red-700">{passwordError}</p>
          )}
          <Button type="submit" loading={passwordForm.formState.isSubmitting}>
            Update Password
          </Button>
        </form>
      </Card>

      {/* Danger zone */}
      <Card title="Danger Zone">
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 bg-red-50 border border-red-500/30 rounded-lg">
            <AlertTriangle size={16} className="text-red-700 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-red-700">Delete Account</p>
              <p className="text-xs text-red-700 mt-0.5">
                Permanently deletes your account, portfolio, watchlists, and all data.
                This cannot be undone.
              </p>
            </div>
          </div>
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm('Are you absolutely sure? This cannot be undone.')) return;
              const res = await fetch('/api/users/me', { method: 'DELETE' });
              if (res.ok) {
                window.location.href = '/login';
              }
            }}
          >
            Delete My Account
          </Button>
        </div>
      </Card>
    </div>
  );
}
