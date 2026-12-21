import { useState } from 'react';
import { DollarSign, Plus, Trash2, Save, CheckCircle2 } from 'lucide-react';

export interface CompanySurcharge {
  id: string;
  name: string;
  type: 'percent' | 'flat';
  amount: number;
  active: boolean;
}

export interface CompanyCustomPricingItem {
  id: string;
  name: string;
  unit: 'flat' | 'per_km' | 'per_mile' | 'per_hour';
  amount: number;
  active: boolean;
}

export interface CustomerCommissionRule {
  id: string;
  customerName: string;
  type: 'percent' | 'flat';
  value: number;
  active: boolean;
}

export interface CompanyPricingConfig {
  distanceUnit: 'km' | 'mile';
  distanceRateActive: boolean;
  distanceRate: number;
  hourlyRateActive: boolean;
  hourlyRate: number;
  flatFeeActive: boolean;
  flatFee: number;
  taxRateActive: boolean;
  taxRate: number;
  driverCommissionType?: 'percent' | 'flat';
  driverCommissionValue?: number;
  surcharges: CompanySurcharge[];
  customItems: CompanyCustomPricingItem[];
  customerCommissions?: CustomerCommissionRule[];
}

export const DEFAULT_COMPANY_PRICING_CONFIG: CompanyPricingConfig = {
  distanceUnit: 'km',
  distanceRateActive: true,
  distanceRate: 2.25,
  hourlyRateActive: true,
  hourlyRate: 95,
  flatFeeActive: false,
  flatFee: 50,
  taxRateActive: true,
  taxRate: 5,
  driverCommissionType: 'percent',
  driverCommissionValue: 30,
  surcharges: [
    { id: 'fuel', name: 'Fuel Surcharge', type: 'percent', amount: 12, active: false },
    { id: 'hotshot', name: 'Rush / Hotshot Surcharge', type: 'flat', amount: 50, active: false },
    { id: 'afterhours', name: 'After-Hours / Weekend', type: 'flat', amount: 75, active: false },
  ],
  customItems: [
    { id: 'wait', name: 'Standby / Wait Time', unit: 'per_hour', amount: 85, active: false },
  ],
  customerCommissions: [],
};

/**
 * Calculates a complete quote using ONLY the active items from a Company's Pricing Config.
 * Accepts distance in km (automatically converts to miles when company uses 'mile').
 */
export function calculateCompanyDeliveryQuote(
  cfg: CompanyPricingConfig,
  distanceKm: number,
  hours: number
) {
  const distUnits = cfg.distanceUnit === 'mile' ? distanceKm * 0.621371 : distanceKm;
  const distanceCost = cfg.distanceRateActive ? distUnits * cfg.distanceRate : 0;
  const hourlyCost = cfg.hourlyRateActive ? hours * cfg.hourlyRate : 0;
  const flatCost = cfg.flatFeeActive ? cfg.flatFee : 0;

  let customFlat = 0;
  let customDistance = 0;
  let customHourly = 0;
  const activeCustomLines: { name: string; amount: number }[] = [];

  for (const item of cfg.customItems || []) {
    if (!item.active) continue;
    let lineAmt = 0;
    if (item.unit === 'flat') {
      lineAmt = item.amount;
      customFlat += lineAmt;
    } else if (item.unit === 'per_km') {
      lineAmt = distanceKm * item.amount;
      customDistance += lineAmt;
    } else if (item.unit === 'per_mile') {
      lineAmt = distanceKm * 0.621371 * item.amount;
      customDistance += lineAmt;
    } else if (item.unit === 'per_hour') {
      lineAmt = hours * item.amount;
      customHourly += lineAmt;
    }
    activeCustomLines.push({ name: item.name, amount: Math.round(lineAmt * 100) / 100 });
  }

  const baseSubtotal = distanceCost + hourlyCost + flatCost + customFlat + customDistance + customHourly;

  let surchargeTotal = 0;
  const activeSurchargeLines: { name: string; amount: number }[] = [];
  for (const s of cfg.surcharges || []) {
    if (!s.active) continue;
    const amt = s.type === 'percent' ? baseSubtotal * (s.amount / 100) : s.amount;
    surchargeTotal += amt;
    activeSurchargeLines.push({ name: s.name, amount: Math.round(amt * 100) / 100 });
  }

  const subtotal = baseSubtotal + surchargeTotal;
  const tax = cfg.taxRateActive ? subtotal * (cfg.taxRate / 100) : 0;
  const total = Math.round((subtotal + tax) * 100) / 100;

  return {
    distanceUnit: cfg.distanceUnit,
    distUnits: Math.round(distUnits * 100) / 100,
    distanceCost: Math.round(distanceCost * 100) / 100,
    hourlyCost: Math.round(hourlyCost * 100) / 100,
    flatCost: Math.round(flatCost * 100) / 100,
    activeSurchargeLines,
    activeCustomLines,
    surchargeTotal: Math.round(surchargeTotal * 100) / 100,
    subtotal: Math.round(subtotal * 100) / 100,
    tax: Math.round(tax * 100) / 100,
    total,
  };
}

interface CompanyPricingPanelProps {
  initialConfig: CompanyPricingConfig;
  companyName: string;
  onSaved: (next: CompanyPricingConfig) => void;
}

export function CompanyPricingPanel({
  initialConfig,
  companyName,
  onSaved,
}: CompanyPricingPanelProps) {
  const [cfg, setCfg] = useState<CompanyPricingConfig>(initialConfig);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);

  // Add new surcharge inputs
  const [newSurName, setNewSurName] = useState('');
  const [newSurType, setNewSurType] = useState<'percent' | 'flat'>('flat');
  const [newSurAmt, setNewSurAmt] = useState('25');

  // Add new custom pricing item inputs
  const [newCustName, setNewCustName] = useState('');
  const [newCustUnit, setNewCustUnit] = useState<'flat' | 'per_km' | 'per_mile' | 'per_hour'>('flat');
  const [newCustAmt, setNewCustAmt] = useState('50');

  // Add new customer-specific driver commission rule
  const [newCommCustomer, setNewCommCustomer] = useState('');
  const [newCommType, setNewCommType] = useState<'percent' | 'flat'>('percent');
  const [newCommVal, setNewCommVal] = useState('35');

  const addCustomerCommission = () => {
    const name = newCommCustomer.trim();
    if (!name) return;
    setCfg((p) => ({
      ...p,
      customerCommissions: [
        ...(p.customerCommissions || []),
        {
          id: `cc-${Date.now()}`,
          customerName: name,
          type: newCommType,
          value: Math.max(0, parseFloat(newCommVal) || 0),
          active: true,
        },
      ],
    }));
    setNewCommCustomer('');
  };

  const sampleQuote = calculateCompanyDeliveryQuote(cfg, 100, 1.5);

  const handleSave = async () => {
    setSaving(true);
    try {
      const resp = await fetch('/api/v1/modules/delivery/pricing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pricingConfig: cfg }),
      });
      if (resp.ok) {
        const data = await resp.json();
        onSaved(data.pricingConfig || cfg);
        setSavedMsg(true);
        setTimeout(() => setSavedMsg(false), 3000);
      }
    } finally {
      setSaving(false);
    }
  };

  const addSurcharge = () => {
    if (!newSurName.trim()) return;
    setCfg((prev) => ({
      ...prev,
      surcharges: [
        ...prev.surcharges,
        {
          id: `sur-${Date.now()}`,
          name: newSurName.trim(),
          type: newSurType,
          amount: Math.max(0, parseFloat(newSurAmt) || 0),
          active: true,
        },
      ],
    }));
    setNewSurName('');
    setNewSurAmt('25');
  };

  const addCustomItem = () => {
    if (!newCustName.trim()) return;
    setCfg((prev) => ({
      ...prev,
      customItems: [
        ...prev.customItems,
        {
          id: `cust-${Date.now()}`,
          name: newCustName.trim(),
          unit: newCustUnit,
          amount: Math.max(0, parseFloat(newCustAmt) || 0),
          active: true,
        },
      ],
    }));
    setNewCustName('');
    setNewCustAmt('50');
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-sky-600" />
            Company Pricing &amp; Rate Card — {companyName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Toggle any rate, surcharge, or custom pricing item ON or OFF. Active rates automatically apply to live dispatch, client portal quotes &amp; invoices.
          </p>
        </div>

        {/* Distance Unit Switcher: Per KM <-> Per Mile */}
        <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setCfg((p) => ({ ...p, distanceUnit: 'km' }))}
            className={`px-3 py-1.5 rounded-lg transition ${
              cfg.distanceUnit === 'km' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Per KM
          </button>
          <button
            type="button"
            onClick={() => setCfg((p) => ({ ...p, distanceUnit: 'mile' }))}
            className={`px-3 py-1.5 rounded-lg transition ${
              cfg.distanceUnit === 'mile' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Per Mile
          </button>
        </div>
      </div>

      {/* Core Toggleable Rates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Per KM / Mile Rate */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 transition ${
            cfg.distanceRateActive ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-slate-50/70 opacity-70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">
              Rate per {cfg.distanceUnit === 'mile' ? 'Mile' : 'KM'}
            </span>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, distanceRateActive: !p.distanceRateActive }))}
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase transition ${
                cfg.distanceRateActive ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'
              }`}
            >
              {cfg.distanceRateActive ? 'Active' : 'Off'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500">$</span>
            <input
              type="number"
              step="0.05"
              min="0"
              disabled={!cfg.distanceRateActive}
              value={cfg.distanceRate}
              onChange={(e) => setCfg((p) => ({ ...p, distanceRate: Math.max(0, parseFloat(e.target.value) || 0) }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono font-bold"
            />
            <span className="text-[11px] font-mono text-slate-500">/{cfg.distanceUnit}</span>
          </div>
        </div>

        {/* 2. Hourly Rate */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 transition ${
            cfg.hourlyRateActive ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-slate-50/70 opacity-70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">Hourly Rate</span>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, hourlyRateActive: !p.hourlyRateActive }))}
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase transition ${
                cfg.hourlyRateActive ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'
              }`}
            >
              {cfg.hourlyRateActive ? 'Active' : 'Off'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500">$</span>
            <input
              type="number"
              step="1"
              min="0"
              disabled={!cfg.hourlyRateActive}
              value={cfg.hourlyRate}
              onChange={(e) => setCfg((p) => ({ ...p, hourlyRate: Math.max(0, parseFloat(e.target.value) || 0) }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono font-bold"
            />
            <span className="text-[11px] font-mono text-slate-500">/hr</span>
          </div>
        </div>

        {/* 3. Base / Flat Dispatch Fee */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 transition ${
            cfg.flatFeeActive ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-slate-50/70 opacity-70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">Base Flat Fee</span>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, flatFeeActive: !p.flatFeeActive }))}
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase transition ${
                cfg.flatFeeActive ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'
              }`}
            >
              {cfg.flatFeeActive ? 'Active' : 'Off'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500">$</span>
            <input
              type="number"
              step="1"
              min="0"
              disabled={!cfg.flatFeeActive}
              value={cfg.flatFee}
              onChange={(e) => setCfg((p) => ({ ...p, flatFee: Math.max(0, parseFloat(e.target.value) || 0) }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono font-bold"
            />
            <span className="text-[11px] font-mono text-slate-500">flat</span>
          </div>
        </div>

        {/* 4. Tax / GST */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 transition ${
            cfg.taxRateActive ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-slate-50/70 opacity-70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">Tax / GST</span>
            <button
              type="button"
              onClick={() => setCfg((p) => ({ ...p, taxRateActive: !p.taxRateActive }))}
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase transition ${
                cfg.taxRateActive ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'
              }`}
            >
              {cfg.taxRateActive ? 'Active' : 'Off'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              step="0.5"
              min="0"
              disabled={!cfg.taxRateActive}
              value={cfg.taxRate}
              onChange={(e) => setCfg((p) => ({ ...p, taxRate: Math.max(0, parseFloat(e.target.value) || 0) }))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono font-bold"
            />
            <span className="text-xs font-mono font-bold text-slate-500">%</span>
          </div>
        </div>
      </div>

      {/* Surcharges & Custom Pricing Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Surcharges */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
          <div className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
            Surcharges (Fuel, Rush / Hotshot, After-Hours)
          </div>
          <div className="space-y-2">
            {cfg.surcharges.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({
                      ...p,
                      surcharges: p.surcharges.map((x) => (x.id === s.id ? { ...x, active: !x.active } : x)),
                    }))
                  }
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${
                    s.active ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {s.active ? 'On' : 'Off'}
                </button>
                <span className="font-semibold text-slate-800 flex-1 truncate">{s.name}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={s.amount}
                  onChange={(e) =>
                    setCfg((p) => ({
                      ...p,
                      surcharges: p.surcharges.map((x) =>
                        x.id === s.id ? { ...x, amount: Math.max(0, parseFloat(e.target.value) || 0) } : x
                      ),
                    }))
                  }
                  className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono font-bold text-right"
                />
                <span className="text-[11px] font-mono text-slate-500 w-6">
                  {s.type === 'percent' ? '%' : '$'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({ ...p, surcharges: p.surcharges.filter((x) => x.id !== s.id) }))
                  }
                  className="p-1 text-slate-400 hover:text-rose-600"
                  title="Delete surcharge"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-1.5 pt-1">
            <input
              type="text"
              value={newSurName}
              onChange={(e) => setNewSurName(e.target.value)}
              placeholder="New surcharge name..."
              className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={newSurType}
              onChange={(e) => setNewSurType(e.target.value as 'percent' | 'flat')}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
            >
              <option value="flat">$ Flat</option>
              <option value="percent">% Pct</option>
            </select>
            <input
              type="number"
              value={newSurAmt}
              onChange={(e) => setNewSurAmt(e.target.value)}
              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono"
            />
            <button
              type="button"
              onClick={addSurcharge}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>

        {/* Custom Pricing Items */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
          <div className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
            Custom Company Pricing (Winch, Wait Time, Lease Fee, etc.)
          </div>
          <div className="space-y-2">
            {cfg.customItems.map((c) => (
              <div
                key={c.id}
                className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({
                      ...p,
                      customItems: p.customItems.map((x) => (x.id === c.id ? { ...x, active: !x.active } : x)),
                    }))
                  }
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${
                    c.active ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {c.active ? 'On' : 'Off'}
                </button>
                <span className="font-semibold text-slate-800 flex-1 truncate">{c.name}</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={c.amount}
                  onChange={(e) =>
                    setCfg((p) => ({
                      ...p,
                      customItems: p.customItems.map((x) =>
                        x.id === c.id ? { ...x, amount: Math.max(0, parseFloat(e.target.value) || 0) } : x
                      ),
                    }))
                  }
                  className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono font-bold text-right"
                />
                <span className="text-[10px] font-mono text-slate-500 w-12 truncate">
                  {c.unit === 'flat' ? 'flat' : c.unit === 'per_km' ? '/km' : c.unit === 'per_mile' ? '/mi' : '/hr'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({ ...p, customItems: p.customItems.filter((x) => x.id !== c.id) }))
                  }
                  className="p-1 text-slate-400 hover:text-rose-600"
                  title="Delete custom price"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-1.5 pt-1">
            <input
              type="text"
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              placeholder="Custom item (e.g. Winch Assist)..."
              className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={newCustUnit}
              onChange={(e) => setNewCustUnit(e.target.value as 'flat' | 'per_km' | 'per_mile' | 'per_hour')}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
            >
              <option value="flat">Flat $</option>
              <option value="per_km">$/km</option>
              <option value="per_mile">$/mile</option>
              <option value="per_hour">$/hr</option>
            </select>
            <input
              type="number"
              value={newCustAmt}
              onChange={(e) => setNewCustAmt(e.target.value)}
              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono"
            />
            <button
              type="button"
              onClick={addCustomItem}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
        </div>
      </div>

      {/* Driver Commission Default & Customer-Specific Commission Rules */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-extrabold text-emerald-950 uppercase tracking-wider">
              Driver Commission Rules (Company Default + Per-Customer Overrides)
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Priority: <strong>Per-Delivery Override</strong> → <strong>Customer Rule</strong> → <strong>Team Member Rate</strong> → <strong>Company Default</strong>. Drivers only see their earned commission, never client invoice totals.
            </p>
          </div>
          <div className="flex items-center gap-1.5 bg-white border border-emerald-200 rounded-xl px-2.5 py-1.5">
            <span className="text-[11px] font-bold text-slate-600">Company Default:</span>
            <select
              value={cfg.driverCommissionType || 'percent'}
              onChange={(e) =>
                setCfg((p) => ({ ...p, driverCommissionType: e.target.value === 'flat' ? 'flat' : 'percent' }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold"
            >
              <option value="percent">% of Job</option>
              <option value="flat">Flat $ / Delivery</option>
            </select>
            <input
              type="number"
              step="1"
              min="0"
              value={cfg.driverCommissionValue ?? 30}
              onChange={(e) =>
                setCfg((p) => ({ ...p, driverCommissionValue: Math.max(0, parseFloat(e.target.value) || 0) }))
              }
              className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono font-bold text-right"
            />
            <span className="text-xs font-mono font-bold text-emerald-700">
              {(cfg.driverCommissionType || 'percent') === 'flat' ? '$' : '%'}
            </span>
          </div>
        </div>

        {/* Customer-Specific Commission Rules List */}
        {(cfg.customerCommissions || []).length > 0 && (
          <div className="space-y-1.5">
            {(cfg.customerCommissions || []).map((rule) => (
              <div
                key={rule.id}
                className="flex flex-wrap items-center gap-2 bg-white border border-emerald-200/80 rounded-xl px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({
                      ...p,
                      customerCommissions: (p.customerCommissions || []).map((x) =>
                        x.id === rule.id ? { ...x, active: !x.active } : x
                      ),
                    }))
                  }
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${
                    rule.active ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {rule.active ? 'On' : 'Off'}
                </button>
                <span className="font-bold text-slate-900 flex-1 truncate">{rule.customerName}</span>
                <select
                  value={rule.type}
                  onChange={(e) =>
                    setCfg((p) => ({
                      ...p,
                      customerCommissions: (p.customerCommissions || []).map((x) =>
                        x.id === rule.id ? { ...x, type: e.target.value === 'flat' ? 'flat' : 'percent' } : x
                      ),
                    }))
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold"
                >
                  <option value="percent">% of Job</option>
                  <option value="flat">Flat $</option>
                </select>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={rule.value}
                  onChange={(e) =>
                    setCfg((p) => ({
                      ...p,
                      customerCommissions: (p.customerCommissions || []).map((x) =>
                        x.id === rule.id ? { ...x, value: Math.max(0, parseFloat(e.target.value) || 0) } : x
                      ),
                    }))
                  }
                  className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono font-bold text-right"
                />
                <span className="text-[11px] font-mono font-bold text-emerald-700 w-4">
                  {rule.type === 'flat' ? '$' : '%'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCfg((p) => ({
                      ...p,
                      customerCommissions: (p.customerCommissions || []).filter((x) => x.id !== rule.id),
                    }))
                  }
                  className="p-1 rounded text-slate-400 hover:text-rose-600"
                  title="Remove customer commission rule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Add Customer Commission Rule Row */}
        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 pt-1">
          <input
            type="text"
            value={newCommCustomer}
            onChange={(e) => setNewCommCustomer(e.target.value)}
            placeholder="Customer name (e.g. Keyera Energy)..."
            className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          />
          <select
            value={newCommType}
            onChange={(e) => setNewCommType(e.target.value === 'flat' ? 'flat' : 'percent')}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
          >
            <option value="percent">% of Job</option>
            <option value="flat">Flat $</option>
          </select>
          <input
            type="number"
            value={newCommVal}
            onChange={(e) => setNewCommVal(e.target.value)}
            className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono"
          />
          <button
            type="button"
            onClick={addCustomerCommission}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Add Customer Rule
          </button>
        </div>
      </div>

      {/* Live Sample Quote Bar + Save Button */}
      <div className="rounded-xl bg-slate-900 text-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs space-y-0.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
            Live Sample Quote (100 km / {sampleQuote.distUnits} {cfg.distanceUnit} • 1.5 hr)
          </div>
          <div className="font-mono text-slate-200">
            Subtotal ${sampleQuote.subtotal.toFixed(2)}
            {cfg.taxRateActive ? ` + Tax (${cfg.taxRate}%) $${sampleQuote.tax.toFixed(2)}` : ' (Tax Off)'} ={' '}
            <strong className="text-emerald-400 text-sm">${sampleQuote.total.toFixed(2)}</strong>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shrink-0 transition"
        >
          {savedMsg ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saving ? 'Saving...' : savedMsg ? 'Saved to Company!' : 'Save Company Pricing'}
        </button>
      </div>
    </div>
  );
}
