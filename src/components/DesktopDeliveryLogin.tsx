import { useState } from 'react';
import { Truck, Mail, Lock, LogIn, AlertCircle, MapPin } from 'lucide-react';
import type { GeoCenterUser } from './AuthModal.tsx';

interface DesktopDeliveryLoginProps {
  onSuccess: (user: GeoCenterUser) => void;
}

export function DesktopDeliveryLogin({ onSuccess }: DesktopDeliveryLoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const resp = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.user) {
        setError(data?.error || 'Invalid email or password.');
        return;
      }
      onSuccess(data.user as GeoCenterUser);
    } catch {
      setError('Could not reach the dispatch server. Check your internet connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-950 via-[#0a2f4d] to-sky-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-slate-200/80 overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-[#0a2f4d] to-sky-800 px-6 py-6 text-white text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center mb-3 shadow-md">
            <Truck className="w-7 h-7 text-sky-300" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[10px] font-extrabold uppercase tracking-wider mb-1.5">
            <MapPin className="w-3 h-3" />
            Delivery &amp; Live Dispatch Console
          </div>
          <h1 className="text-xl font-black tracking-tight">My GeoCenter Delivery</h1>
          <p className="text-xs text-slate-300 mt-1">
            Sign in to open the Live Delivery Map &amp; Dispatch Console
          </p>
        </div>

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-bold text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-extrabold text-slate-700 mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="dispatcher@company.com"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none pl-10 pr-3.5 py-2.5 text-sm font-medium text-slate-900 transition"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-extrabold text-slate-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none pl-10 pr-3.5 py-2.5 text-sm font-medium text-slate-900 transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-black shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {busy ? 'Signing In…' : 'Sign In & Open Delivery Map'}
          </button>

          <div className="pt-2 text-center text-[11px] text-slate-400 border-t border-slate-100">
            © 2026 SargTechGroup. All rights reserved.
          </div>
        </form>
      </div>
    </div>
  );
}
