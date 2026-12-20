import { useState } from 'react';
import {
  X,
  User,
  Building2,
  Briefcase,
  Globe2,
  Phone,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  KeyRound,
} from 'lucide-react';
import type { GeoCenterUser } from './AuthModal.tsx';
import { CrsPicker } from './CrsPicker.tsx';

interface ProfileModalProps {
  user: GeoCenterUser;
  isOnboarding?: boolean;
  onClose: () => void;
  onUpdated: (user: GeoCenterUser) => void;
}

const ROLE_OPTIONS = [
  'GIS Analyst',
  'Land Surveyor',
  'Civil / CAD Engineer',
  'Urban Planner',
  'Environmental Scientist',
  'Software Developer',
  'Real Estate / Agriculture',
  'Student / Researcher',
  'Other',
];

export function ProfileModal({
  user,
  isOnboarding = false,
  onClose,
  onUpdated,
}: ProfileModalProps) {
  const [tab, setTab] = useState<'profile' | 'security'>('profile');

  // Profile fields
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [organization, setOrganization] = useState(user.organization || '');
  const [roleTitle, setRoleTitle] = useState(user.roleTitle || '');
  const [country, setCountry] = useState(user.country || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [defaultCrs, setDefaultCrs] = useState(user.defaultCrs || 'EPSG:4326');
  const [bio, setBio] = useState(user.bio || '');

  // Password change fields
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const resp = await fetch('/api/v1/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName,
          organization,
          roleTitle,
          country,
          phone,
          defaultCrs,
          bio,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Could not save profile.');
        return;
      }
      onUpdated(data.user);
      setMessage('Profile saved!');
      if (isOnboarding) {
        setTimeout(() => onClose(), 500);
      }
    } catch {
      setError('Unable to save profile right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      const resp = await fetch('/api/v1/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Could not update password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Password updated and all other sessions signed out.');
    } catch {
      setError('Unable to update password right now.');
    } finally {
      setSaving(false);
    }
  };

  const usedMb = (user.storageUsedBytes / (1024 * 1024)).toFixed(1);
  const limitMb = Math.round(user.storageLimitBytes / (1024 * 1024));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-sky-900 text-white flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">
              {isOnboarding ? 'Complete Your Profile' : 'Account Profile & Security'}
            </h2>
            <p className="text-xs text-sky-200 mt-0.5">
              {user.email} • Plan: {user.planId.toUpperCase()} • {user.creditBalance.toFixed(2)} credits left
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        {!isOnboarding && (
          <div className="px-6 pt-3 border-b border-slate-100 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTab('profile');
                setError(null);
                setMessage(null);
              }}
              className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
                tab === 'profile'
                  ? 'border-sky-600 text-sky-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Profile Details
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('security');
                setError(null);
                setMessage(null);
              }}
              className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
                tab === 'security'
                  ? 'border-sky-600 text-sky-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Security &amp; Password
            </button>
          </div>
        )}

        <div className="p-6 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {message && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {tab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {isOnboarding && (
                <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-xs text-sky-900">
                  Welcome! Your existing guest credit usage has been carried over ({user.creditBalance.toFixed(2)} of {user.maxCredits} credits remaining). Tell us a bit about your work to customize your workspace.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full / Display Name *
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Company / Organization
                  </label>
                  <div className="relative">
                    <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                      placeholder="e.g. Summit Survey Co."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Role / Field
                  </label>
                  <div className="relative">
                    <Briefcase className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <select
                      value={roleTitle}
                      onChange={(e) => setRoleTitle(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-sky-400"
                    >
                      <option value="">Select your role...</option>
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Country / Region
                  </label>
                  <div className="relative">
                    <Globe2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="e.g. United States, Canada"
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone (optional)
                  </label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 (555) 123-4567"
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                </div>
              </div>

              <CrsPicker
                label="Default Coordinate Reference System"
                value={defaultCrs}
                onChange={setDefaultCrs}
              />

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  About / Notes (optional)
                </label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="What kind of GIS, CAD, or mapping workflows do you use?"
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>

              {!isOnboarding && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs text-slate-600">
                  <span>Workspace Storage</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {usedMb} MB / {limitMb} MB
                  </span>
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  {isOnboarding ? 'Skip for now' : 'Close'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
                >
                  {saving ? 'Saving...' : isOnboarding ? 'Complete Profile' : 'Save Profile'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <span>
                  Use at least 8 characters with uppercase, lowercase, and a number or symbol. Changing your password signs out all other active devices.
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {saving ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
