import { useState } from 'react';
import {
  AlertTriangle,
  FileText,
  Upload,
  Link2,
  Trash2,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';

export interface SdsSheetItem {
  id: string;
  name: string;
  mimeType: string;
  dataUrl?: string;
  url?: string;
  sizeBytes?: number;
}

export const TDG_PLACARD_PRESETS = [
  'Class 2.1 Flammable Gas',
  'Class 2.3 Toxic Gas (H2S)',
  'Class 3 Flammable Liquid',
  'Class 4 Flammable Solid',
  'Class 5.1 Oxidizer',
  'Class 6.1 Toxic',
  'Class 8 Corrosive',
  'Class 9 Misc / Env',
];

export function openSdsSheet(sheet: SdsSheetItem) {
  if (sheet.url) {
    window.open(sheet.url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (!sheet.dataUrl) return;
  try {
    const parts = sheet.dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : sheet.mimeType || 'application/pdf';
    const bstr = atob(parts[1] || '');
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
    const blob = new Blob([u8], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = sheet.name || 'SDS-Sheet.pdf';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    window.open(sheet.dataUrl, '_blank', 'noopener,noreferrer');
  }
}

interface HazmatSdsSectionProps {
  placardsRequired: boolean;
  onPlacardsRequiredChange: (v: boolean) => void;
  placardClasses: string;
  onPlacardClassesChange: (v: string) => void;
  sdsSheets: SdsSheetItem[];
  onSdsSheetsChange: (sheets: SdsSheetItem[]) => void;
  compact?: boolean;
}

export function HazmatSdsSection({
  placardsRequired,
  onPlacardsRequiredChange,
  placardClasses,
  onPlacardClassesChange,
  sdsSheets,
  onSdsSheetsChange,
  compact = false,
}: HazmatSdsSectionProps) {
  const [sdsUrlInput, setSdsUrlInput] = useState('');
  const [sdsUrlName, setSdsUrlName] = useState('');
  const [showUrlAdd, setShowUrlAdd] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const togglePreset = (preset: string) => {
    const list = placardClasses
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.includes(preset)) {
      onPlacardClassesChange(list.filter((s) => s !== preset).join(', '));
    } else {
      onPlacardClassesChange([...list, preset].join(', '));
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);

    const remaining = Math.max(0, 6 - sdsSheets.length);
    const toRead = Array.from(files).slice(0, remaining);
    if (toRead.length === 0) {
      setUploadError('Maximum 6 SDS sheets per delivery.');
      return;
    }

    for (const file of toRead) {
      if (file.size > 2.5 * 1024 * 1024) {
        setUploadError(`"${file.name}" is over 2.5 MB — compress it or paste an SDS link.`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        onSdsSheetsChange([
          ...sdsSheets,
          {
            id: `sds-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'application/pdf',
            dataUrl,
            sizeBytes: file.size,
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const handleAddUrl = () => {
    const u = sdsUrlInput.trim();
    if (!u || !/^https?:\/\//i.test(u)) {
      setUploadError('Enter a valid https:// SDS link.');
      return;
    }
    setUploadError(null);
    onSdsSheetsChange([
      ...sdsSheets,
      {
        id: `sds-url-${Date.now()}`,
        name: sdsUrlName.trim() || 'SDS Sheet Link',
        mimeType: 'text/url',
        url: u,
      },
    ]);
    setSdsUrlInput('');
    setSdsUrlName('');
    setShowUrlAdd(false);
  };

  const removeSheet = (id: string) => {
    onSdsSheetsChange(sdsSheets.filter((s) => s.id !== id));
  };

  return (
    <div
      className={`rounded-xl border transition ${
        placardsRequired
          ? 'bg-amber-50/70 border-amber-300'
          : 'bg-slate-50 border-slate-200'
      } ${compact ? 'p-2.5 space-y-2' : 'p-3.5 space-y-3'}`}
    >
      {/* Placards Required Header + Toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              placardsRequired ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-600'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900 leading-tight">
              TDG / Hazmat Placards Required
            </div>
            {!compact && (
              <div className="text-[10px] text-slate-500">
                Alerts the assigned driver with a safety banner &amp; required placard classes.
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onPlacardsRequiredChange(!placardsRequired)}
          className={`px-3 py-1 rounded-full text-[11px] font-extrabold transition shrink-0 ${
            placardsRequired
              ? 'bg-amber-600 text-white shadow-xs'
              : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100'
          }`}
        >
          {placardsRequired ? 'REQUIRED' : 'No Placards'}
        </button>
      </div>

      {/* Placard Classes & UN# Selector */}
      {placardsRequired && (
        <div className="space-y-2 pt-1">
          {!compact && (
            <div className="flex flex-wrap gap-1">
              {TDG_PLACARD_PRESETS.map((preset) => {
                const selected = placardClasses
                  .split(',')
                  .map((s) => s.trim())
                  .includes(preset);
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => togglePreset(preset)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition ${
                      selected
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          )}
          <input
            type="text"
            value={placardClasses}
            onChange={(e) => onPlacardClassesChange(e.target.value)}
            placeholder="Placard class & UN# (e.g. Class 3 Flammable Liquid, UN1203)"
            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
          />
        </div>
      )}

      {/* SDS Sheets Section */}
      <div className="pt-2 border-t border-slate-200/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-sky-600" />
            SDS Sheets ({sdsSheets.length})
          </div>
          <div className="flex items-center gap-1.5">
            <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-sky-700 text-[11px] font-bold inline-flex items-center gap-1 transition">
              <Upload className="w-3 h-3" />
              Upload SDS
              <input
                type="file"
                accept=".pdf,image/*,.doc,.docx,.txt"
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => setShowUrlAdd((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 transition"
            >
              <Link2 className="w-3 h-3" />
              Link URL
            </button>
          </div>
        </div>

        {showUrlAdd && (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 bg-white p-2 rounded-lg border border-slate-200">
            <input
              type="text"
              value={sdsUrlName}
              onChange={(e) => setSdsUrlName(e.target.value)}
              placeholder="Sheet name (e.g. Methanol SDS)"
              className="sm:col-span-4 rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
            />
            <input
              type="url"
              value={sdsUrlInput}
              onChange={(e) => setSdsUrlInput(e.target.value)}
              placeholder="https://example.com/sds.pdf"
              className="sm:col-span-6 rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
            />
            <button
              type="button"
              onClick={handleAddUrl}
              className="sm:col-span-2 px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-extrabold"
            >
              Add
            </button>
          </div>
        )}

        {uploadError && (
          <div className="text-[11px] font-semibold text-rose-600">{uploadError}</div>
        )}

        {sdsSheets.length > 0 && (
          <div className="space-y-1">
            {sdsSheets.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
              >
                <button
                  type="button"
                  onClick={() => openSdsSheet(s)}
                  className="flex items-center gap-1.5 text-sky-700 hover:text-sky-900 font-bold truncate text-left"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{s.name}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  {s.sizeBytes ? (
                    <span className="text-[10px] font-mono text-slate-400">
                      {(s.sizeBytes / 1024).toFixed(0)} KB
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => removeSheet(s.id)}
                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    title="Remove SDS sheet"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface HazmatSdsBadgesProps {
  placardsRequired?: boolean;
  placardClasses?: string;
  sdsSheets?: SdsSheetItem[];
}

export function HazmatSdsBadges({
  placardsRequired,
  placardClasses,
  sdsSheets,
}: HazmatSdsBadgesProps) {
  const sheets = Array.isArray(sdsSheets) ? sdsSheets : [];
  if (!placardsRequired && sheets.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {placardsRequired && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-extrabold">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          PLACARDS REQUIRED{placardClasses ? `: ${placardClasses}` : ''}
        </span>
      )}
      {sheets.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => openSdsSheet(s)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-bold transition"
          title={`Open SDS Sheet: ${s.name}`}
        >
          <FileText className="w-3 h-3 shrink-0" />
          SDS: {s.name}
          <ExternalLink className="w-2.5 h-2.5 opacity-70" />
        </button>
      ))}
    </div>
  );
}
