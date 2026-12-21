import { useState } from 'react';
import {
  X,
  Send,
  Printer,
  Mail,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Image as ImageIcon,
} from 'lucide-react';
import type { SdsSheetItem } from './HazmatSdsSection.tsx';

export type PaymentStatus = 'unpaid' | 'paid' | 'delinquent';

export interface DeliveryPhotoItem {
  id: string;
  name: string;
  caption: string;
  dataUrl: string;
  takenAt: string;
  uploadedBy: string;
  lat?: number | null;
  lng?: number | null;
  lsd?: string;
  includeOnInvoice: boolean;
}

export interface InvoiceableDeliveryJob {
  id: number;
  companyName: string;
  invoiceNumber: string;
  poNumber?: string;
  priority?: string;
  customerName: string;
  customerContact: string;
  requestedByEmail?: string;
  assignedName: string;
  pickupAddress: string;
  pickupLsd: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  dropoffLsd: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
  itemDescription: string;
  notes: string;
  placardsRequired?: boolean;
  placardClasses?: string;
  sdsSheets?: SdsSheetItem[];
  driverAckAt?: string | null;
  status: string;
  paymentStatus?: PaymentStatus;
  invoiceSentAt?: string | null;
  invoiceSentTo?: string;
  invoiceDueDate?: string | null;
  deliveryPhotos?: DeliveryPhotoItem[];
  ratePerKm: number;
  ratePerHour: number;
  flatFee: number;
  taxRate: number;
  trackedKm: number;
  trackedHours: number;
  invoiceTotal: number;
  requiredBy?: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export async function compressImageFileToDataUrl(file: File, maxDim = 1100, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo file.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Empty photo data.'));
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function printDetailedDeliveryInvoice(job: InvoiceableDeliveryJob) {
  const kmLine = job.trackedKm * job.ratePerKm;
  const hrLine = job.trackedHours * job.ratePerHour;
  const subtotal = job.flatFee + kmLine + hrLine;
  const taxAmt = subtotal * (job.taxRate / 100);
  const payStatus: PaymentStatus = job.paymentStatus || 'unpaid';
  const payLabel =
    payStatus === 'paid' ? 'PAID IN FULL' : payStatus === 'delinquent' ? 'DELINQUENT — PAST DUE' : 'NOT PAID / DUE';
  const payColors =
    payStatus === 'paid'
      ? 'background:#ecfdf5;color:#047857;border:1.5px solid #10b981;'
      : payStatus === 'delinquent'
        ? 'background:#fef2f2;color:#b91c1c;border:1.5px solid #ef4444;'
        : 'background:#fffbeb;color:#b45309;border:1.5px solid #f59e0b;';

  const includedPhotos = (job.deliveryPhotos || []).filter((p) => p.includeOnInvoice !== false);
  const dueStr = job.invoiceDueDate
    ? new Date(job.invoiceDueDate).toLocaleDateString()
    : new Date(new Date(job.createdAt).getTime() + 30 * 86400_000).toLocaleDateString();

  const win = window.open('', '_blank', 'width=900,height=980');
  if (!win) return;

  win.document.write(`<!doctype html>
<html><head><title>Invoice ${escapeHtml(job.invoiceNumber)}</title>
<style>
  body { font-family: Inter, system-ui, -apple-system, sans-serif; color: #0f172a; padding: 36px; max-width: 820px; margin: 0 auto; line-height: 1.45; }
  .head { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:3px solid #0284c7; padding-bottom:18px; margin-bottom:22px; gap:20px; }
  h1 { margin:0; font-size:24px; color:#0f172a; }
  .sub { font-size:12px; color:#64748b; margin-top:4px; }
  .stamp { display:inline-block; padding:5px 12px; border-radius:999px; font-weight:800; font-size:11px; letter-spacing:0.06em; text-transform:uppercase; ${payColors} }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:18px; margin-bottom:18px; }
  .card { background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:14px; font-size:12.5px; }
  .card-title { font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:0.08em; color:#0284c7; margin-bottom:6px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .hazmat { background:#fffbeb; border:1.5px solid #f59e0b; border-radius:10px; padding:10px 14px; margin-bottom:18px; font-size:12.5px; color:#92400e; }
  table { width:100%; border-collapse:collapse; margin-top:8px; }
  th, td { padding:10px 10px; border-bottom:1px solid #e2e8f0; text-align:left; font-size:13px; }
  th { background:#f1f5f9; font-size:11px; text-transform:uppercase; color:#475569; letter-spacing:0.04em; }
  .num { text-align:right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .subtotal-row td { background:#f8fafc; font-weight:700; }
  .total-row td { font-size:17px; font-weight:900; border-top:2.5px solid #0f172a; background:#f0f9ff; color:#0f172a; }
  .photos-section { margin-top:26px; page-break-inside:avoid; }
  .photos-grid { display:grid; grid-template-columns:repeat(2, 1fr); gap:14px; margin-top:10px; }
  .photo-card { border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; background:#fff; }
  .photo-card img { width:100%; height:190px; object-fit:cover; display:block; }
  .photo-meta { padding:8px 10px; font-size:11px; color:#475569; }
  .footer { margin-top:28px; padding-top:14px; border-top:1px solid #e2e8f0; font-size:11px; color:#64748b; display:flex; justify-content:space-between; }
  @media print { body { padding: 18px; } }
</style></head><body>
  <div class="head">
    <div>
      <h1>${escapeHtml(job.companyName || 'My GeoCenter Dispatch')}</h1>
      <div class="sub">Detailed Field Delivery, Hotshot &amp; Dispatch Invoice</div>
      ${job.poNumber ? `<div style="margin-top:6px;font-size:12px;font-weight:700">PO / AFE Reference: <span class="mono">${escapeHtml(job.poNumber)}</span></div>` : ''}
    </div>
    <div style="text-align:right">
      <div style="font-size:20px;font-weight:900" class="mono">${escapeHtml(job.invoiceNumber)}</div>
      <div class="sub">Issued: ${new Date(job.createdAt).toLocaleDateString()} &bull; Due: <strong>${dueStr}</strong></div>
      ${job.invoiceSentAt ? `<div class="sub">Sent: ${new Date(job.invoiceSentAt).toLocaleString()}${job.invoiceSentTo ? ` to ${escapeHtml(job.invoiceSentTo)}` : ''}</div>` : ''}
      <div style="margin-top:8px"><span class="stamp">${payLabel}</span></div>
    </div>
  </div>

  <div class="grid2">
    <div class="card">
      <div class="card-title">Bill To / Client</div>
      <div style="font-size:14px;font-weight:800;color:#0f172a">${escapeHtml(job.customerName)}</div>
      ${job.customerContact ? `<div>Phone / Contact: ${escapeHtml(job.customerContact)}</div>` : ''}
      ${job.requestedByEmail ? `<div>Email: ${escapeHtml(job.requestedByEmail)}</div>` : ''}
      ${job.priority && job.priority !== 'standard' ? `<div style="margin-top:4px;font-weight:700;color:#be123c">Priority: ${escapeHtml(job.priority.toUpperCase())}</div>` : ''}
    </div>
    <div class="card">
      <div class="card-title">Dispatch &amp; Driver Log</div>
      <div><strong>Assigned Driver:</strong> ${escapeHtml(job.assignedName || 'Unassigned')}</div>
      <div><strong>Job Status:</strong> ${escapeHtml(job.status.replace('_', ' ').toUpperCase())}</div>
      ${job.requiredBy ? `<div><strong>Delivery Required By:</strong> ${new Date(job.requiredBy).toLocaleString()}</div>` : ''}
      ${job.driverAckAt ? `<div><strong>Driver Accepted:</strong> ${new Date(job.driverAckAt).toLocaleString()}</div>` : ''}
      ${job.startedAt ? `<div><strong>Started En Route:</strong> ${new Date(job.startedAt).toLocaleString()}</div>` : ''}
      ${job.completedAt ? `<div><strong>Delivered At:</strong> ${new Date(job.completedAt).toLocaleString()}</div>` : ''}
    </div>
  </div>

  <div class="grid2">
    <div class="card">
      <div class="card-title">1. Pickup Location</div>
      <div style="font-weight:700">${escapeHtml(job.pickupAddress || job.pickupLsd || '—')}</div>
      ${job.pickupLsd ? `<div class="mono" style="color:#0369a1">LSD: ${escapeHtml(job.pickupLsd)}</div>` : ''}
      ${job.pickupLat !== null && job.pickupLng !== null ? `<div class="mono" style="font-size:11px;color:#64748b">GPS: ${job.pickupLat.toFixed(5)}, ${job.pickupLng.toFixed(5)}</div>` : ''}
    </div>
    <div class="card">
      <div class="card-title">2. Dropoff Location</div>
      <div style="font-weight:700">${escapeHtml(job.dropoffAddress || job.dropoffLsd || '—')}</div>
      ${job.dropoffLsd ? `<div class="mono" style="color:#047857">LSD: ${escapeHtml(job.dropoffLsd)}</div>` : ''}
      ${job.dropoffLat !== null && job.dropoffLng !== null ? `<div class="mono" style="font-size:11px;color:#64748b">GPS: ${job.dropoffLat.toFixed(5)}, ${job.dropoffLng.toFixed(5)}</div>` : ''}
    </div>
  </div>

  ${
    job.itemDescription || job.notes
      ? `<div class="card" style="margin-bottom:18px">
          <div class="card-title">Freight / Load Details &amp; Notes</div>
          ${job.itemDescription ? `<div><strong>Load:</strong> ${escapeHtml(job.itemDescription)}</div>` : ''}
          ${job.notes ? `<div style="margin-top:4px;color:#475569"><strong>Notes:</strong> ${escapeHtml(job.notes)}</div>` : ''}
        </div>`
      : ''
  }

  ${
    job.placardsRequired || (job.sdsSheets && job.sdsSheets.length > 0)
      ? `<div class="hazmat">
          ${job.placardsRequired ? `<div><strong>&#9888; TDG / HAZMAT PLACARDS REQUIRED:</strong> ${escapeHtml(job.placardClasses || 'Yes')}</div>` : ''}
          ${job.sdsSheets && job.sdsSheets.length > 0 ? `<div style="margin-top:3px"><strong>SDS Sheets Attached:</strong> ${job.sdsSheets.map((s) => escapeHtml(s.name)).join(', ')}</div>` : ''}
        </div>`
      : ''
  }

  <table>
    <thead>
      <tr>
        <th>Description / Billing Line</th>
        <th class="num">Quantity</th>
        <th class="num">Unit Rate</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${
        job.flatFee > 0
          ? `<tr>
              <td>Base Dispatch / Flat Fee &amp; Surcharges</td>
              <td class="num">1</td>
              <td class="num">$${job.flatFee.toFixed(2)}</td>
              <td class="num">$${job.flatFee.toFixed(2)}</td>
            </tr>`
          : ''
      }
      <tr>
        <td>GPS-Tracked Road Distance (KM)</td>
        <td class="num">${job.trackedKm.toFixed(2)} km</td>
        <td class="num">$${job.ratePerKm.toFixed(2)} / km</td>
        <td class="num">$${kmLine.toFixed(2)}</td>
      </tr>
      <tr>
        <td>Field &amp; Driving Time (Hours)</td>
        <td class="num">${job.trackedHours.toFixed(2)} hrs</td>
        <td class="num">$${job.ratePerHour.toFixed(2)} / hr</td>
        <td class="num">$${hrLine.toFixed(2)}</td>
      </tr>
      <tr class="subtotal-row">
        <td colspan="3" class="num">Subtotal</td>
        <td class="num">$${subtotal.toFixed(2)}</td>
      </tr>
      <tr>
        <td colspan="3" class="num">Tax / GST (${job.taxRate.toFixed(2)}%)</td>
        <td class="num">$${taxAmt.toFixed(2)}</td>
      </tr>
      <tr class="total-row">
        <td colspan="3" class="num">Total Invoice Amount</td>
        <td class="num">$${job.invoiceTotal.toFixed(2)}</td>
      </tr>
    </tbody>
  </table>

  ${
    includedPhotos.length > 0
      ? `<div class="photos-section">
          <div class="card-title" style="font-size:12px">Proof of Delivery (POD) &amp; Field Photos (${includedPhotos.length})</div>
          <div class="photos-grid">
            ${includedPhotos
              .map(
                (p) => `
              <div class="photo-card">
                <img src="${p.dataUrl}" alt="${escapeHtml(p.name)}" />
                <div class="photo-meta">
                  <div style="font-weight:700;color:#0f172a">${escapeHtml(p.caption || p.name)}</div>
                  <div>Taken: ${new Date(p.takenAt).toLocaleString()} &bull; By ${escapeHtml(p.uploadedBy)}</div>
                  ${p.lsd ? `<div class="mono" style="color:#0369a1">LSD: ${escapeHtml(p.lsd)}</div>` : ''}
                </div>
              </div>`
              )
              .join('')}
          </div>
        </div>`
      : ''
  }

  <div class="footer">
    <span>Generated via My GeoCenter Delivery &amp; Dispatch</span>
    <span>Invoice ${escapeHtml(job.invoiceNumber)} &bull; Terms: Net 30</span>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body></html>`);
  win.document.close();
}

interface SendInvoiceModalProps {
  job: InvoiceableDeliveryJob | null;
  onClose: () => void;
  onSent: (updated: {
    jobId: number;
    invoiceSentAt: string;
    invoiceSentTo: string;
    invoiceDueDate: string;
    paymentStatus: PaymentStatus;
    deliveryPhotos: DeliveryPhotoItem[];
  }) => void;
}

export function SendInvoiceModal({ job, onClose, onSent }: SendInvoiceModalProps) {
  const [recipientEmail, setRecipientEmail] = useState(
    job?.invoiceSentTo || job?.requestedByEmail || ''
  );
  const [dueDays, setDueDays] = useState<number>(30);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(job?.paymentStatus || 'unpaid');
  const [includedPhotoIds, setIncludedPhotoIds] = useState<string[]>(() =>
    (job?.deliveryPhotos || []).filter((p) => p.includeOnInvoice !== false).map((p) => p.id)
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!job) return null;
  const photos = job.deliveryPhotos || [];

  const togglePhoto = (id: string) => {
    setIncludedPhotoIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSend = async (openEmailClient: boolean) => {
    setSending(true);
    setError(null);
    try {
      const dueDate = new Date(Date.now() + dueDays * 86400_000).toISOString();
      const resp = await fetch(`/api/v1/modules/delivery/jobs/${job.id}/send-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sentTo: recipientEmail.trim(),
          dueDate,
          paymentStatus,
          includedPhotoIds,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Could not send invoice.');
        return;
      }

      const updatedJob: InvoiceableDeliveryJob = {
        ...job,
        status: 'invoiced',
        paymentStatus: data.paymentStatus,
        invoiceSentAt: data.invoiceSentAt,
        invoiceSentTo: data.invoiceSentTo,
        invoiceDueDate: data.invoiceDueDate,
        deliveryPhotos: data.deliveryPhotos || photos,
      };

      onSent({
        jobId: job.id,
        invoiceSentAt: data.invoiceSentAt,
        invoiceSentTo: data.invoiceSentTo,
        invoiceDueDate: data.invoiceDueDate,
        paymentStatus: data.paymentStatus,
        deliveryPhotos: data.deliveryPhotos || photos,
      });

      // Open printable detailed PDF invoice
      printDetailedDeliveryInvoice(updatedJob);

      // Optionally launch pre-filled client email
      if (openEmailClient && recipientEmail.trim()) {
        const subject = encodeURIComponent(
          `Invoice ${job.invoiceNumber} — ${job.companyName || 'Delivery Dispatch'} ($${job.invoiceTotal.toFixed(2)})`
        );
        const body = encodeURIComponent(
          `Hello ${job.customerName},\n\nPlease find attached Invoice ${job.invoiceNumber} for your delivery from ${
            job.pickupAddress || job.pickupLsd || 'Pickup'
          } to ${job.dropoffAddress || job.dropoffLsd || 'Dropoff'}.\n\nDistance: ${job.trackedKm.toFixed(
            2
          )} km\nTime: ${job.trackedHours.toFixed(2)} hrs\nTotal Due: $${job.invoiceTotal.toFixed(
            2
          )}\nStatus: ${paymentStatus.toUpperCase()}\n\nThank you,\n${job.companyName || 'Dispatch'}`
        );
        window.location.href = `mailto:${encodeURIComponent(recipientEmail.trim())}?subject=${subject}&body=${body}`;
      }

      onClose();
    } catch {
      setError('Network error while sending invoice.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1900] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="bg-gradient-to-r from-slate-900 via-[#0a2f4d] to-sky-900 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5" />
              Send Detailed Invoice
            </div>
            <h3 className="text-base font-black tracking-tight">
              {job.invoiceNumber} — {job.customerName} (${job.invoiceTotal.toFixed(2)})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Recipient Billing Email
            </label>
            <input
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="accounting@clientcompany.com"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Payment Terms</label>
              <select
                value={dueDays}
                onChange={(e) => setDueDays(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value={0}>Due on Receipt</option>
                <option value={15}>Net 15 Days</option>
                <option value={30}>Net 30 Days</option>
                <option value={45}>Net 45 Days</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Payment Status</label>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
              >
                <option value="unpaid">Not Paid</option>
                <option value="paid">Paid</option>
                <option value="delinquent">Delinquent</option>
              </select>
            </div>
          </div>

          {/* Select Delivery Photos to Include on Invoice */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-sky-600" />
                Include Delivery Photos on Invoice ({includedPhotoIds.length} / {photos.length})
              </div>
              {photos.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setIncludedPhotoIds(
                      includedPhotoIds.length === photos.length ? [] : photos.map((p) => p.id)
                    )
                  }
                  className="text-[11px] font-bold text-sky-600 hover:underline"
                >
                  {includedPhotoIds.length === photos.length ? 'Unselect All' : 'Select All'}
                </button>
              )}
            </div>

            {photos.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
                No driver delivery photos attached yet. Drivers can add photos from their phone anytime.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {photos.map((p) => {
                  const checked = includedPhotoIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePhoto(p.id)}
                      className={`relative rounded-xl overflow-hidden border-2 text-left transition ${
                        checked ? 'border-sky-600 ring-2 ring-sky-200' : 'border-slate-200 opacity-65'
                      }`}
                    >
                      <img src={p.dataUrl} alt={p.name} className="w-full h-24 object-cover" />
                      <div className="p-1.5 bg-white text-[10px] font-bold text-slate-700 truncate">
                        {p.caption || p.name}
                      </div>
                      <span
                        className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shadow ${
                          checked ? 'bg-sky-600 text-white' : 'bg-white/90 text-slate-400'
                        }`}
                      >
                        {checked ? '✓' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => handleSend(false)}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            Save &amp; Print PDF
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => handleSend(true)}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
          >
            <Mail className="w-3.5 h-3.5" />
            {sending ? 'Sending...' : 'Send Email & PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function PaymentStatusBadge({ status }: { status?: PaymentStatus }) {
  const s = status || 'unpaid';
  if (s === 'paid') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold uppercase">
        <CheckCircle2 className="w-3 h-3" />
        Paid
      </span>
    );
  }
  if (s === 'delinquent') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-extrabold uppercase">
        <AlertTriangle className="w-3 h-3" />
        Delinquent
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold uppercase">
      <Clock className="w-3 h-3" />
      Not Paid
    </span>
  );
}
