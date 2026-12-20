import { useEffect, useState, useCallback } from 'react';
import {
  Shield,
  Users,
  DollarSign,
  Map as MapIcon,
  Layers,
  Globe2,
  RefreshCw,
  Plus,
  RotateCcw,
  Truck,
} from 'lucide-react';

interface AdminOverview {
  totalUsers: number;
  totalSavedMaps: number;
  totalDatasets: number;
  totalGuestIps: number;
  revenueCents: number;
  succeededPayments: number;
}

interface AdminUserRow {
  id: number;
  uuid: string;
  email: string;
  display_name: string;
  plan_id: string;
  credit_balance: string;
  credits_used_total: string;
  storage_used_bytes: string;
  organization: string;
  is_admin: boolean;
  is_active: boolean;
  created_at: string;
  delivery_enabled?: boolean;
  delivery_status?: string | null;
  delivery_plan_tier?: string | null;
  delivery_seat_limit?: number | null;
  delivery_company_name?: string | null;
}

interface AdminGuestRow {
  guest_key: string;
  balance: string;
  used_total: string;
  updated_at: string;
}

interface AdminPaymentRow {
  id: number;
  email: string;
  display_name: string;
  plan_id: string;
  amount_cents: number;
  currency: string;
  credits_granted: string;
  status: string;
  created_at: string;
}

interface AdminDashboardProps {
  onDeliveryStatusChanged?: () => void;
}

export function AdminDashboard({ onDeliveryStatusChanged }: AdminDashboardProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [guests, setGuests] = useState<AdminGuestRow[]>([]);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [o, u, g, p] = await Promise.all([
        fetch('/api/v1/admin/overview').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/admin/users').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/admin/guests').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/admin/payments').then((r) => (r.ok ? r.json() : null)),
      ]);
      if (o) setOverview(o);
      if (u?.users) setUsers(u.users);
      if (g?.guests) setGuests(g.guests);
      if (p?.payments) setPayments(p.payments);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((c) => (c === msg ? null : c)), 3000);
  };

  const adjustCredits = async (userId: number, amount: number) => {
    const resp = await fetch(`/api/v1/admin/users/${userId}/credits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, note: `Admin grant (${amount > 0 ? '+' : ''}${amount} cr)` }),
    });
    if (resp.ok) {
      showNotice(`Adjusted user #${userId} by ${amount > 0 ? '+' : ''}${amount} credits.`);
      loadAll();
    }
  };

  const updateUser = async (
    userId: number,
    patch: { planId?: string; isActive?: boolean; isAdmin?: boolean }
  ) => {
    const resp = await fetch(`/api/v1/admin/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (resp.ok) {
      showNotice(`Updated user #${userId}.`);
      loadAll();
    }
  };

  const toggleDeliveryMode = async (
    userId: number,
    active: boolean,
    planTier: 'starter' | 'fleet_pro' = 'fleet_pro'
  ) => {
    const resp = await fetch(`/api/v1/admin/users/${userId}/delivery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active, planTier }),
    });
    if (resp.ok) {
      showNotice(
        active
          ? `Activated Delivery Mode (${planTier === 'fleet_pro' ? 'Fleet Pro' : 'Starter'}) for user #${userId}!`
          : `Disabled Delivery Mode for user #${userId}.`
      );
      loadAll();
      onDeliveryStatusChanged?.();
    }
  };

  const resetGuest = async (key: string) => {
    const resp = await fetch(`/api/v1/admin/guests/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    });
    if (resp.ok) {
      showNotice(`Reset guest credit cap for ${key}.`);
      loadAll();
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-slate-900 to-sky-900 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
            <Shield className="w-5 h-5 text-sky-300" />
          </div>
          <div>
            <h2 className="font-extrabold text-lg">My GeoCenter Admin Console</h2>
            <p className="text-xs text-sky-200">
              Manage accounts, credit balances, plans, payments, and guest IP caps
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      {/* Overview KPIs */}
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: 'Registered Users', val: overview.totalUsers, icon: Users, color: 'text-sky-600' },
            { label: 'Total Revenue', val: `$${(overview.revenueCents / 100).toFixed(2)}`, icon: DollarSign, color: 'text-emerald-600' },
            { label: 'Saved Maps', val: overview.totalSavedMaps, icon: MapIcon, color: 'text-teal-600' },
            { label: 'Cloud Datasets', val: overview.totalDatasets, icon: Layers, color: 'text-indigo-600' },
            { label: 'Guest IPs Tracked', val: overview.totalGuestIps, icon: Globe2, color: 'text-amber-600' },
          ].map((k) => {
            const Icon = k.icon;
            return (
              <div key={k.label} className="bg-white rounded-2xl border border-slate-200 p-4">
                <Icon className={`w-4 h-4 ${k.color} mb-1.5`} />
                <div className="text-xl font-extrabold text-slate-900 font-mono">{k.val}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{k.label}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Users Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/80 font-bold text-sm text-slate-900">
          Users ({users.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-2.5">User</th>
                <th className="px-4 py-2.5">Plan</th>
                <th className="px-4 py-2.5">Credits</th>
                <th className="px-4 py-2.5">Quick Grant</th>
                <th className="px-4 py-2.5">Delivery Mode</th>
                <th className="px-4 py-2.5">Status / Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                      {u.display_name}
                      {u.is_admin && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                          ADMIN
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{u.email}</div>
                    <div className="font-mono text-[10px] text-slate-400">{u.uuid}</div>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={u.plan_id}
                      onChange={(e) => updateUser(u.id, { planId: e.target.value })}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                    >
                      <option value="free">Free</option>
                      <option value="payg">PAYG</option>
                      <option value="basic">Basic</option>
                      <option value="standard">Standard</option>
                      <option value="premium">Premium</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 font-mono">
                    <div className="font-bold text-slate-900">{Number(u.credit_balance).toFixed(2)} cr</div>
                    <div className="text-[10px] text-slate-400">Used: {Number(u.credits_used_total).toFixed(2)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustCredits(u.id, 25)}
                        className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" />25
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustCredits(u.id, 500)}
                        className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" />500
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {u.delivery_enabled || u.delivery_status === 'active' || u.delivery_status === 'trial' ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleDeliveryMode(u.id, false)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold transition"
                          title="Delivery Mode is ON in DB — click to toggle OFF"
                        >
                          <span className="w-2 h-2 rounded-full bg-white" />
                          <Truck className="w-3 h-3" />
                          ON · {u.delivery_plan_tier === 'fleet_pro' ? 'Fleet Pro' : 'Starter'}
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleDeliveryMode(u.id, true, 'starter')}
                          className="px-2 py-1 rounded-full bg-slate-200 hover:bg-sky-600 hover:text-white text-slate-700 text-[10px] font-bold transition"
                          title="Toggle Delivery Mode ON (Starter $49/mo)"
                        >
                          OFF · + Starter
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleDeliveryMode(u.id, true, 'fleet_pro')}
                          className="px-2 py-1 rounded-full bg-slate-900 hover:bg-sky-600 text-white text-[10px] font-bold transition"
                          title="Toggle Delivery Mode ON (Fleet Pro $149/mo)"
                        >
                          + Fleet Pro
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 space-x-1.5">
                    <button
                      type="button"
                      onClick={() => updateUser(u.id, { isActive: !u.is_active })}
                      className={`px-2 py-1 rounded-lg font-semibold text-[11px] ${
                        u.is_active
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {u.is_active ? 'Active' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateUser(u.id, { isAdmin: !u.is_admin })}
                      className="px-2 py-1 rounded-lg border border-slate-200 hover:border-sky-400 text-slate-600 text-[11px]"
                    >
                      {u.is_admin ? 'Revoke Admin' : 'Make Admin'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Guest IPs + Payments */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/80 font-bold text-sm text-slate-900">
            Guest 4-Credit Cap Tracker ({guests.length})
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
            {guests.length === 0 ? (
              <div className="p-6 text-center text-slate-500">No guest IPs tracked yet.</div>
            ) : (
              guests.map((g) => (
                <div key={g.guest_key} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-semibold text-slate-800">{g.guest_key}</div>
                    <div className="text-[11px] text-slate-500">
                      Balance: {Number(g.balance).toFixed(2)} cr • Used: {Number(g.used_total).toFixed(2)} cr
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => resetGuest(g.guest_key)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-sky-400 text-slate-600 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/80 font-bold text-sm text-slate-900">
            Recent Payments ({payments.length})
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
            {payments.length === 0 ? (
              <div className="p-6 text-center text-slate-500">No payments recorded yet.</div>
            ) : (
              payments.map((p) => (
                <div key={p.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800">{p.email}</div>
                    <div className="text-[11px] text-slate-500">
                      {p.plan_id.toUpperCase()} • +{Number(p.credits_granted).toFixed(0)} cr • {p.status}
                    </div>
                  </div>
                  <span className="font-mono font-bold text-emerald-700">
                    ${(p.amount_cents / 100).toFixed(2)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
