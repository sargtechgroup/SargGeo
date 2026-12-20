import { useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  Send,
  Inbox,
  Check,
  X,
  Copy,
  MapPin,
  Layers,
  MessageSquare,
  RefreshCw,
  Trash2,
  Smartphone,
  Map as MapIcon,
  FolderKanban,
} from 'lucide-react';
import type { GeoCenterUser } from './AuthModal.tsx';
import type { ParsedDataset } from '../engine/geoConverter.ts';
import type { SavedMapProject } from './SaveProjectModal.tsx';

interface ConnectionItem {
  id: number;
  status: 'pending' | 'accepted';
  direction: 'incoming' | 'outgoing';
  partnerId: number;
  partnerUuid: string;
  partnerEmail: string;
  partnerName: string;
  partnerOrg: string;
  createdAt: string;
}

interface SharedInboxItem {
  id: number;
  itemType: 'location' | 'dataset' | 'project' | 'note';
  title: string;
  message: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
  isRead: boolean;
  createdAt: string;
  senderName: string;
  senderEmail: string;
}

interface SharedSentItem {
  id: number;
  itemType: string;
  title: string;
  message: string;
  createdAt: string;
  recipientName: string;
  recipientEmail: string;
}

interface ConnectHubProps {
  user: GeoCenterUser | null;
  datasets: ParsedDataset[];
  onOpenAuth: () => void;
  onImportSharedDataset: (ds: ParsedDataset) => void;
  onOpenSharedProject: (proj: SavedMapProject) => void;
  onLocateSharedPoint: (lat: number, lng: number, label: string, lsd?: string) => void;
}

const SAVED_LOCATIONS_KEY = 'my_geocenter_saved_locations_v1';
const PROJECT_LIBRARY_KEY = 'my_geocenter_saved_projects_v2';

export function ConnectHub({
  user,
  datasets,
  onOpenAuth,
  onImportSharedDataset,
  onOpenSharedProject,
  onLocateSharedPoint,
}: ConnectHubProps) {
  const [connections, setConnections] = useState<ConnectionItem[]>([]);
  const [inbox, setInbox] = useState<SharedInboxItem[]>([]);
  const [sent, setSent] = useState<SharedSentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Share form state
  const [recipientId, setRecipientId] = useState<string>('');
  const [shareType, setShareType] = useState<'dataset' | 'location' | 'project' | 'note'>('dataset');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [selectedLocIdx, setSelectedLocIdx] = useState<number>(0);
  const [selectedProjIdx, setSelectedProjIdx] = useState<number>(0);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteCoords, setNoteCoords] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [sending, setSending] = useState(false);

  // Read local saved locations & projects for sharing
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const savedLocations: any[] = (() => {
    try {
      const raw = localStorage.getItem(SAVED_LOCATIONS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  })();

  const savedProjects: SavedMapProject[] = (() => {
    try {
      const raw = localStorage.getItem(PROJECT_LIBRARY_KEY);
      return raw ? (JSON.parse(raw) as SavedMapProject[]) : [];
    } catch {
      return [];
    }
  })();

  const showNotice = (msg: string) => {
    setError(null);
    setNotice(msg);
    setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3500);
  };

  const loadSummary = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const resp = await fetch('/api/v1/connect/summary');
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not load connections');
      setConnections(data.connections || []);
      setInbox(data.inbox || []);
      setSent(data.sent || []);
      const accepted = (data.connections || []).filter((c: ConnectionItem) => c.status === 'accepted');
      if (!recipientId && accepted[0]) setRecipientId(String(accepted[0].partnerId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load account connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary();
    // Auto-poll every 20s so mobile & desktop accounts stay synced live
    if (!user) return;
    const id = setInterval(loadSummary, 20000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!selectedDatasetId && datasets[0]) setSelectedDatasetId(datasets[0].id);
  }, [datasets, selectedDatasetId]);

  const handleSendConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetInput.trim()) return;
    setError(null);
    try {
      const resp = await fetch('/api/v1/connect/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetInput.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not send request');
      setTargetInput('');
      showNotice(
        data.status === 'accepted'
          ? `Connected with ${data.partnerName}!`
          : `Connection request sent to ${data.partnerName}.`
      );
      loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    }
  };

  const handleRespond = async (connectionId: number, action: 'accept' | 'decline') => {
    try {
      await fetch('/api/v1/connect/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId, action }),
      });
      showNotice(action === 'accept' ? 'Connection accepted!' : 'Request declined.');
      loadSummary();
    } catch {
      setError('Could not update request.');
    }
  };

  const handleRemoveConnection = async (connectionId: number) => {
    await fetch(`/api/v1/connect/${connectionId}`, { method: 'DELETE' }).catch(() => {});
    showNotice('Connection removed.');
    loadSummary();
  };

  const handleShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientId) {
      setError('Select a connected teammate first.');
      return;
    }

    let title = '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let payload: any = {};

    if (shareType === 'dataset') {
      const ds = datasets.find((d) => d.id === selectedDatasetId);
      if (!ds) {
        setError('Add or select a map layer first.');
        return;
      }
      title = ds.name;
      payload = { dataset: ds };
    } else if (shareType === 'location') {
      const loc = savedLocations[selectedLocIdx];
      if (!loc) {
        setError('Save an LSD or GPS location on the Map first.');
        return;
      }
      title = `LSD ${loc.normalized}`;
      payload = {
        lat: loc.lat,
        lng: loc.lng,
        lsd: loc.normalized,
        quarter: loc.quarter,
        section: loc.section,
      };
    } else if (shareType === 'project') {
      const proj = savedProjects[selectedProjIdx];
      if (!proj) {
        setError('Save a Map Project first.');
        return;
      }
      title = proj.title;
      payload = { project: proj };
    } else {
      if (!noteTitle.trim()) {
        setError('Enter a title for your field note.');
        return;
      }
      title = noteTitle.trim();
      const m = noteCoords.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
      payload = m ? { lat: Number(m[1]), lng: Number(m[2]) } : {};
    }

    setSending(true);
    setError(null);
    try {
      const resp = await fetch('/api/v1/connect/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientId: Number(recipientId),
          itemType: shareType,
          title,
          message: shareMessage.trim(),
          payload,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Share failed');
      setShareMessage('');
      setNoteTitle('');
      showNotice(`Shared "${title}" with your connected teammate!`);
      loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Share failed.');
    } finally {
      setSending(false);
    }
  };

  const handleOpenInboxItem = async (item: SharedInboxItem) => {
    if (!item.isRead) {
      fetch(`/api/v1/connect/items/${item.id}/read`, { method: 'POST' }).catch(() => {});
      setInbox((prev) => prev.map((x) => (x.id === item.id ? { ...x, isRead: true } : x)));
    }
    if (item.itemType === 'dataset' && item.payload?.dataset) {
      onImportSharedDataset(item.payload.dataset as ParsedDataset);
    } else if (item.itemType === 'project' && item.payload?.project) {
      onOpenSharedProject(item.payload.project as SavedMapProject);
    } else if (Number.isFinite(Number(item.payload?.lat)) && Number.isFinite(Number(item.payload?.lng))) {
      onLocateSharedPoint(
        Number(item.payload.lat),
        Number(item.payload.lng),
        item.title,
        item.payload.lsd ? String(item.payload.lsd) : undefined
      );
    }
  };

  const acceptedConnections = connections.filter((c) => c.status === 'accepted');
  const incomingRequests = connections.filter((c) => c.status === 'pending' && c.direction === 'incoming');
  const outgoingRequests = connections.filter((c) => c.status === 'pending' && c.direction === 'outgoing');

  if (!user) {
    return (
      <div className="max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center mx-auto">
          <Users className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-extrabold text-slate-900">
          Connect Accounts Across iPhone, Android &amp; Web
        </h1>
        <p className="text-xs text-slate-600 leading-relaxed">
          Sign in to connect with teammates by Email or Account UUID and instantly share Saved LSD Locations, Elevation Pins, Map Projects, Layers, and Field Notes across iPhone (PWA), Android (PWA / APK), and Desktop.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
        >
          Sign In / Create Account
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-sky-950 to-teal-900 text-white p-5 sm:p-6 shadow-lg flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-sky-400/20 text-sky-200 border border-sky-400/30">
            <Smartphone className="w-3.5 h-3.5" />
            iPhone · Android · Desktop Live Sync
          </div>
          <h1 className="text-xl font-extrabold tracking-tight">Account Connect &amp; Team Share</h1>
          <p className="text-xs text-sky-200">
            Connect accounts by Email or Account UUID to send LSD locations, map layers, projects &amp; field notes in real time.
          </p>
        </div>

        <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-xs space-y-1">
          <div className="text-sky-200 text-[10px] uppercase font-semibold">Your Account ID (Share with Teammates)</div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold text-white text-[11px]">{user.uuid}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(user.uuid);
                setCopiedId(true);
                setTimeout(() => setCopiedId(false), 1800);
              }}
              className="p-1 rounded bg-white/15 hover:bg-white/25"
              title="Copy Account UUID"
            >
              {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Connect Accounts & Share Form */}
        <div className="lg:col-span-5 space-y-5">
          {/* Add Connection */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-sky-600" />
                Connect an Account
              </h2>
              <button
                type="button"
                onClick={loadSummary}
                className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-slate-50"
                title="Refresh"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <form onSubmit={handleSendConnect} className="flex gap-2">
              <input
                type="text"
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                placeholder="Teammate email or Account UUID..."
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shrink-0"
              >
                Connect
              </button>
            </form>

            {/* Incoming Requests */}
            {incomingRequests.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <div className="text-[10px] font-bold uppercase text-amber-700">
                  Incoming Requests ({incomingRequests.length})
                </div>
                {incomingRequests.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{c.partnerName}</div>
                      <div className="text-[10px] text-slate-500 truncate">{c.partnerEmail}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRespond(c.id, 'accept')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(c.id, 'decline')}
                        className="p-1 rounded-lg bg-white border border-slate-200 text-slate-500 hover:text-rose-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Connected Accounts List */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                Connected Accounts ({acceptedConnections.length})
              </div>
              {acceptedConnections.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No connected accounts yet. Enter a teammate&apos;s email or UUID above to link accounts.
                </p>
              ) : (
                acceptedConnections.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{c.partnerName}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {c.partnerEmail} {c.partnerOrg ? `· ${c.partnerOrg}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveConnection(c.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title="Remove connection"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
              {outgoingRequests.length > 0 && (
                <div className="text-[11px] text-slate-400 pt-1">
                  Pending sent: {outgoingRequests.map((x) => x.partnerEmail).join(', ')}
                </div>
              )}
            </div>
          </div>

          {/* Share Data to Connected Account */}
          <form
            onSubmit={handleShareSubmit}
            className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-3"
          >
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Send className="w-4 h-4 text-teal-600" />
              Share Data to Connected Account
            </h2>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Send To</label>
              <select
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="">Select connected account...</option>
                {acceptedConnections.map((c) => (
                  <option key={c.partnerId} value={c.partnerId}>
                    {c.partnerName} ({c.partnerEmail})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-4 gap-1.5 text-[11px] font-semibold">
              {[
                { id: 'dataset' as const, label: 'Layer', icon: Layers },
                { id: 'location' as const, label: 'LSD / GPS', icon: MapPin },
                { id: 'project' as const, label: 'Project', icon: FolderKanban },
                { id: 'note' as const, label: 'Field Note', icon: MessageSquare },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setShareType(t.id)}
                    className={`py-2 px-1 rounded-xl border flex flex-col items-center gap-1 transition ${
                      shareType === t.id
                        ? 'bg-teal-600 text-white border-teal-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-teal-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {shareType === 'dataset' && (
              <select
                value={selectedDatasetId}
                onChange={(e) => setSelectedDatasetId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {datasets.length === 0 && <option value="">No active map layers loaded</option>}
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.featureCount} features)
                  </option>
                ))}
              </select>
            )}

            {shareType === 'location' && (
              <select
                value={selectedLocIdx}
                onChange={(e) => setSelectedLocIdx(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {savedLocations.length === 0 && <option value={0}>No saved LSD locations yet</option>}
                {savedLocations.map((loc, idx) => (
                  <option key={loc.id || idx} value={idx}>
                    {loc.normalized} ({Number(loc.lat).toFixed(4)}, {Number(loc.lng).toFixed(4)})
                  </option>
                ))}
              </select>
            )}

            {shareType === 'project' && (
              <select
                value={selectedProjIdx}
                onChange={(e) => setSelectedProjIdx(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {savedProjects.length === 0 && <option value={0}>No saved map projects yet</option>}
                {savedProjects.map((p, idx) => (
                  <option key={p.id} value={idx}>
                    {p.title} ({p.datasets.length} layers)
                  </option>
                ))}
              </select>
            )}

            {shareType === 'note' && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Field note title (e.g. Gate access at 13-5-53-26-W4)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={noteCoords}
                  onChange={(e) => setNoteCoords(e.target.value)}
                  placeholder="Optional GPS (e.g. 53.550, -113.800)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}

            <input
              type="text"
              value={shareMessage}
              onChange={(e) => setShareMessage(e.target.value)}
              placeholder="Optional message for teammate..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />

            <button
              type="submit"
              disabled={sending || acceptedConnections.length === 0}
              className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Sending...' : 'Send to Connected Account'}
            </button>
          </form>
        </div>

        {/* Right Column: Shared Inbox & Sent History */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Inbox className="w-4 h-4 text-sky-600" />
                Shared With You ({inbox.length})
              </h2>
              <span className="text-[11px] text-slate-400">Auto-syncs every 20s</span>
            </div>
            {inbox.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Nothing shared with your account yet. When a connected teammate sends a location, layer, project, or note from their iPhone, Android, or Desktop, it appears here immediately.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                {inbox.map((item) => (
                  <div
                    key={item.id}
                    className={`p-4 flex flex-wrap items-center justify-between gap-3 ${
                      item.isRead ? 'bg-white' : 'bg-sky-50/50'
                    }`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-100 text-sky-800">
                          {item.itemType}
                        </span>
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {item.title}
                        </span>
                        {!item.isRead && (
                          <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                        )}
                      </div>
                      {item.message && (
                        <p className="text-xs text-slate-600">{item.message}</p>
                      )}
                      <div className="text-[10px] text-slate-400">
                        From <strong>{item.senderName}</strong> ({item.senderEmail}) ·{' '}
                        {new Date(item.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenInboxItem(item)}
                      className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <MapIcon className="w-3.5 h-3.5" />
                      Open on Map
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {sent.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Recently Sent ({sent.length})
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {sent.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between text-xs bg-slate-50 rounded-lg px-3 py-1.5"
                  >
                    <span className="font-medium text-slate-800 truncate">
                      [{s.itemType}] {s.title} → <span className="text-slate-500">{s.recipientName}</span>
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0 ml-2">
                      {new Date(s.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
