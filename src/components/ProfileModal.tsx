import { useEffect, useState } from 'react';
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
  MapPin,
  Crosshair,
  Layers,
  Truck,
  Radio,
} from 'lucide-react';
import type { GeoCenterUser } from './AuthModal.tsx';
import { CrsPicker } from './CrsPicker.tsx';

interface ProfileModalProps {
  user: GeoCenterUser;
  isOnboarding?: boolean;
  onClose: () => void;
  onUpdated: (user: GeoCenterUser) => void;
  onOpenDelivery?: () => void;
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

const MAP_CENTER_PRESETS = [
  { label: 'Edmonton, AB', lat: 53.5461, lng: -113.4938, zoom: 10 },
  { label: 'Calgary, AB', lat: 51.0447, lng: -114.0719, zoom: 10 },
  { label: 'Red Deer, AB', lat: 52.2681, lng: -113.8112, zoom: 11 },
  { label: 'Fort McMurray, AB', lat: 56.7267, lng: -111.379, zoom: 10 },
  { label: 'Regina, SK', lat: 50.4452, lng: -104.6189, zoom: 10 },
  { label: 'Vancouver, BC', lat: 49.2827, lng: -123.1207, zoom: 10 },
  { label: 'Winnipeg, MB', lat: 49.8951, lng: -97.1384, zoom: 10 },
  { label: 'Toronto, ON', lat: 43.6532, lng: -79.3832, zoom: 10 },
  { label: 'Houston, TX', lat: 29.7604, lng: -95.3698, zoom: 10 },
];

export const DEFAULT_MAP_CENTER_KEY = 'my_geocenter_default_map_center_v1';

export function ProfileModal({
  user,
  isOnboarding = false,
  onClose,
  onUpdated,
  onOpenDelivery,
}: ProfileModalProps) {
  const [tab, setTab] = useState<'profile' | 'active' | 'security'>('profile');
  const [deliverySub, setDeliverySub] = useState<{
    companyName: string;
    planTier: string;
    basePriceMonthly: number;
    perUserPrice: number;
    seatLimit: number;
    seatsUsed: number;
    status: string;
  } | null>(null);
  const [loadingModules, setLoadingModules] = useState(false);

  useEffect(() => {
    setLoadingModules(true);
    fetch('/api/v1/modules/delivery/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.subscription) {
          setDeliverySub({
            companyName: data.subscription.companyName,
            planTier: data.subscription.planTier,
            basePriceMonthly: Number(data.subscription.basePriceMonthly || 49),
            perUserPrice: Number(data.subscription.perUserPrice || 25),
            seatLimit: Number(data.subscription.seatLimit || 2),
            seatsUsed: Array.isArray(data.teamMembers) ? data.teamMembers.length : 1,
            status: data.subscription.status || 'active',
          });
        } else {
          setDeliverySub(null);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingModules(false));
  }, [user.id]);

  const gpsOnlineActive =
    typeof window !== 'undefined' && localStorage.getItem('my_geocenter_go_online_v1') === 'true';

  // Profile fields
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [organization, setOrganization] = useState(user.organization || '');
  const [roleTitle, setRoleTitle] = useState(user.roleTitle || '');
  const [country, setCountry] = useState(user.country || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [defaultCrs, setDefaultCrs] = useState(user.defaultCrs || 'EPSG:4326');
  const [bio, setBio] = useState(user.bio || '');
  const [defaultMapLat, setDefaultMapLat] = useState<string>(
    user.defaultMapLat !== null && user.defaultMapLat !== undefined
      ? String(user.defaultMapLat)
      : ''
  );
  const [defaultMapLng, setDefaultMapLng] = useState<string>(
    user.defaultMapLng !== null && user.defaultMapLng !== undefined
      ? String(user.defaultMapLng)
      : ''
  );
  const [defaultMapZoom, setDefaultMapZoom] = useState<number>(
    user.defaultMapZoom !== null && user.defaultMapZoom !== undefined
      ? user.defaultMapZoom
      : 10
  );
  const [locatingGps, setLocatingGps] = useState(false);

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
          defaultMapLat: defaultMapLat.trim() === '' ? null : Number(defaultMapLat),
          defaultMapLng: defaultMapLng.trim() === '' ? null : Number(defaultMapLng),
          defaultMapZoom: defaultMapLat.trim() === '' || defaultMapLng.trim() === '' ? null : defaultMapZoom,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Could not save profile.');
        return;
      }
      try {
        if (
          data.user?.defaultMapLat !== null &&
          data.user?.defaultMapLat !== undefined &&
          data.user?.defaultMapLng !== null &&
          data.user?.defaultMapLng !== undefined
        ) {
          localStorage.setItem(
            DEFAULT_MAP_CENTER_KEY,
            JSON.stringify({
              lat: data.user.defaultMapLat,
              lng: data.user.defaultMapLng,
              zoom: data.user.defaultMapZoom || 10,
            })
          );
        } else {
          localStorage.removeItem(DEFAULT_MAP_CENTER_KEY);
        }
      } catch {
        // ignore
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
                setTab('active');
                setError(null);
                setMessage(null);
              }}
              className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
                tab === 'active'
                  ? 'border-sky-600 text-sky-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Active Plan &amp; Modules
              {deliverySub && (
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
              )}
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

          {tab === 'active' ? (
            <div className="space-y-4">
              {/* Core GIS Plan Card */}
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-sm font-extrabold text-slate-900">
                      Core GIS Platform — {user.planId.toUpperCase()} Plan
                    </span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold uppercase">
                    Active
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
                  <div className="rounded-xl bg-white border border-emerald-100 p-2.5">
                    <div className="text-[10px] text-slate-500 font-sans font-bold uppercase">Credits Left</div>
                    <div className="font-black text-slate-900 mt-0.5">
                      {user.creditBalance.toFixed(2)} / {user.maxCredits}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white border border-emerald-100 p-2.5">
                    <div className="text-[10px] text-slate-500 font-sans font-bold uppercase">Cloud Storage</div>
                    <div className="font-black text-slate-900 mt-0.5">
                      {(user.storageUsedBytes / (1024 * 1024)).toFixed(1)} / {Math.round(user.storageLimitBytes / (1024 * 1024))} MB
                    </div>
                  </div>
                  <div className="rounded-xl bg-white border border-emerald-100 p-2.5 col-span-2 sm:col-span-1">
                    <div className="text-[10px] text-slate-500 font-sans font-bold uppercase">Account Role</div>
                    <div className="font-black text-sky-700 mt-0.5">
                      {user.isAdmin ? 'Admin' : 'Member'}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 text-[10px] font-bold">
                  {[
                    '66 Instant GIS/CAD/Raster Formats',
                    'Full-Screen Live Map',
                    'Canadian ATS/DLS LSD',
                    'Offline GPS Recorder',
                    'Account Connect',
                    'GEO Dude',
                  ].map((feat) => (
                    <span
                      key={feat}
                      className="px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800"
                    >
                      ✓ {feat}
                    </span>
                  ))}
                </div>
              </div>

              {/* Paid Monthly Module: Delivery & Hotshot Dispatch */}
              <div
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  deliverySub
                    ? 'border-sky-200 bg-sky-50/50'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Truck className={`w-4 h-4 shrink-0 ${deliverySub ? 'text-sky-600' : 'text-slate-400'}`} />
                    <span className="text-sm font-extrabold text-slate-900">
                      Delivery &amp; Hotshot Dispatch Module
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                      loadingModules
                        ? 'bg-slate-200 text-slate-600'
                        : deliverySub
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {loadingModules ? 'Checking...' : deliverySub ? 'Active' : 'Not Active'}
                  </span>
                </div>

                {deliverySub ? (
                  <>
                    <div className="text-xs text-slate-700">
                      <strong>{deliverySub.planTier === 'fleet_pro' ? 'Fleet Pro Bundle' : 'Starter Company Dispatch'}</strong> for{' '}
                      <strong>{deliverySub.companyName}</strong>
                    </div>
                    <div className="text-xs font-mono text-slate-600">
                      Seats: <strong>{deliverySub.seatsUsed} / {deliverySub.seatLimit}</strong> • Monthly:{' '}
                      <strong>
                        $
                        {deliverySub.basePriceMonthly +
                          Math.max(0, deliverySub.seatLimit - (deliverySub.planTier === 'fleet_pro' ? 6 : 2)) *
                            deliverySub.perUserPrice}
                        /mo
                      </strong>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                      {['Delivery Dispatch Map', 'Hotshot & Driver Crew', 'Live KM & Hours', 'Company Client Portal', 'PDF Invoicing'].map((item) => (
                        <span key={item} className="px-2 py-0.5 rounded-full bg-white border border-sky-200 text-sky-800">
                          ✓ {item}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    Not active on this account yet. Activate Starter ($49/mo for 2 users) or Fleet Pro ($149/mo for 6 users) to unlock Delivery Mode, Hotshot dispatch, live KM/hours &amp; invoicing.
                  </p>
                )}

                {onOpenDelivery && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenDelivery();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
                  >
                    {deliverySub ? 'Open Delivery Mode' : 'View & Activate Delivery Module'}
                  </button>
                )}
              </div>

              {/* Live GPS Online Broadcasting Status */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Radio className={`w-4 h-4 ${gpsOnlineActive ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">Live GPS Online Broadcasting</div>
                    <div className="text-[11px] text-slate-500">
                      {gpsOnlineActive
                        ? 'Currently broadcasting live GPS to connected & company users.'
                        : 'Currently Offline — tap Go Online on the Map when ready.'}
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${
                    gpsOnlineActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {gpsOnlineActive ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>
          ) : tab === 'profile' ? (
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

              {/* Default Home Map Center & Zoom */}
              <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-sky-600" />
                    Default Map Center &amp; Zoom
                  </div>
                  <button
                    type="button"
                    disabled={locatingGps}
                    onClick={() => {
                      if (!('geolocation' in navigator)) {
                        setError('GPS is not supported in this browser.');
                        return;
                      }
                      setLocatingGps(true);
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setDefaultMapLat(pos.coords.latitude.toFixed(5));
                          setDefaultMapLng(pos.coords.longitude.toFixed(5));
                          setDefaultMapZoom(11);
                          setLocatingGps(false);
                        },
                        (err) => {
                          setError(`Could not read GPS: ${err.message}`);
                          setLocatingGps(false);
                        },
                        { enableHighAccuracy: true, timeout: 10000 }
                      );
                    }}
                    className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold flex items-center gap-1 transition disabled:opacity-50"
                  >
                    <Crosshair className="w-3 h-3" />
                    {locatingGps ? 'Locating...' : 'Use My GPS'}
                  </button>
                </div>

                {/* Quick City Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {MAP_CENTER_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setDefaultMapLat(String(p.lat));
                        setDefaultMapLng(String(p.lng));
                        setDefaultMapZoom(p.zoom);
                      }}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-sky-100 border border-sky-200/80 text-[10px] font-semibold text-slate-700 transition"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                      Latitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={defaultMapLat}
                      onChange={(e) => setDefaultMapLat(e.target.value)}
                      placeholder="53.5461"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                      Longitude
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={defaultMapLng}
                      onChange={(e) => setDefaultMapLng(e.target.value)}
                      placeholder="-113.4938"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                      Zoom ({defaultMapZoom})
                    </label>
                    <input
                      type="range"
                      min={4}
                      max={16}
                      value={defaultMapZoom}
                      onChange={(e) => setDefaultMapZoom(Number(e.target.value))}
                      className="w-full mt-2"
                    />
                  </div>
                </div>
              </div>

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
