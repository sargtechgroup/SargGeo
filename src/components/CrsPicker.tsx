import { useState, useRef, useEffect } from 'react';
import { Search, Globe, ChevronDown, Lock } from 'lucide-react';
import { CRS_MAP, searchCrs } from '../data/crsCatalog.ts';

interface CrsPickerProps {
  label: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  lockedReason?: string;
}

export function CrsPicker({ label, value, onChange, disabled, lockedReason }: CrsPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = CRS_MAP.get(value.toUpperCase());
  const results = searchCrs(query, 40);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  return (
    <div className="relative" ref={containerRef}>
      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
        {label}
      </label>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition ${
          disabled
            ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
            : 'bg-white border-slate-200 hover:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {disabled ? (
            <Lock className="w-4 h-4 text-amber-500 shrink-0" />
          ) : (
            <Globe className="w-4 h-4 text-sky-600 shrink-0" />
          )}
          <div className="truncate">
            <span className="font-mono text-xs font-semibold text-sky-700 mr-2">{value}</span>
            <span className="text-sm font-medium text-slate-800 truncate">
              {selected?.name ?? 'Custom CRS'}
            </span>
          </div>
        </div>
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      {lockedReason && (
        <p className="mt-1 text-xs text-amber-700 flex items-center gap-1">
          <Lock className="w-3 h-3 shrink-0" />
          {lockedReason}
        </p>
      )}

      {open && !disabled && (
        <div className="absolute z-50 mt-1.5 w-full bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400 ml-1" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search EPSG code, name, or region (e.g. 27700, UTM, ETRS89)..."
              className="w-full text-sm focus:outline-none py-1 text-slate-800 placeholder:text-slate-400"
            />
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-50">
            {results.map((crs) => (
              <button
                key={crs.code}
                type="button"
                onClick={() => {
                  onChange(crs.code);
                  setOpen(false);
                  setQuery('');
                }}
                className={`w-full px-3 py-2 text-left hover:bg-sky-50 transition flex items-center justify-between gap-2 ${
                  crs.code === value ? 'bg-sky-50/80' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-sky-700 bg-sky-100/70 px-1.5 py-0.5 rounded">
                      {crs.code}
                    </span>
                    <span className="text-sm font-medium text-slate-800 truncate">{crs.name}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{crs.region}</div>
                </div>
                <span className="text-[11px] font-mono text-slate-400 shrink-0">{crs.unit}</span>
              </button>
            ))}
            {results.length === 0 && (
              <div className="p-4 text-center text-sm text-slate-500">
                No matching CRS found. Try &ldquo;WGS 84&rdquo;, &ldquo;UTM&rdquo;, &ldquo;ETRS89&rdquo;, or an EPSG code.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
