export const GUEST_MAX_CREDITS = 4.0;

export interface CreditUsageRecord {
  id: string;
  action: string;
  cost: number;
  remainingAfter: number;
  timestamp: string;
}

export interface CreditAccountState {
  planId: 'guest' | 'payg' | 'basic' | 'standard' | 'premium';
  planName: string;
  isGuest: boolean;
  balance: number;
  maxCredits: number;
  usedTotal: number;
  history: CreditUsageRecord[];
}

export type BillingCycle = 'monthly' | 'bimonthly' | 'yearly';

export const BILLING_CYCLES: {
  id: BillingCycle;
  label: string;
  discountBadge?: string;
  multiplier: number; // per-month price multiplier
  monthsPerBill: number;
  billLabel: string;
}[] = [
  { id: 'monthly', label: 'Monthly', multiplier: 1, monthsPerBill: 1, billLabel: 'billed monthly' },
  { id: 'bimonthly', label: 'Bi-Monthly', discountBadge: 'Save 10%', multiplier: 0.9, monthsPerBill: 2, billLabel: 'billed every 2 months' },
  { id: 'yearly', label: 'Yearly', discountBadge: 'Save 20%', multiplier: 0.8, monthsPerBill: 12, billLabel: 'billed yearly' },
];

export interface PricingTier {
  id: 'guest' | 'basic' | 'standard' | 'premium';
  name: string;
  creditsLabel: string;
  monthlyCredits: number;
  conversionsNote: string;
  priceMonthly: number;
  perCreditLabel: string;
  popular?: boolean;
  ctaLabel: string;
  features: string[];
}

export const PRICING_TIERS: PricingTier[] = [
  {
    id: 'guest',
    name: 'Guest (Unregistered)',
    creditsLabel: '4 credits total',
    monthlyCredits: 4,
    conversionsNote: 'Hard cap · about 4–5 typical conversions',
    priceMonthly: 0,
    perCreditLabel: 'No card needed · one-time limit',
    ctaLabel: 'Current plan',
    features: [
      '4 credits total (hard cap, no refill)',
      '100 MB Data workspace',
      'All 126 GIS, CAD, GPS & Raster formats',
      'Free Map Viewer panning & Pre-Save Wizard',
      'Clean CSV for Excel, Calc, Sheets & SQL',
    ],
  },
  {
    id: 'basic',
    name: 'Basic',
    creditsLabel: '50 credits / month',
    monthlyCredits: 50,
    conversionsNote: 'about 50–65 typical conversions',
    priceMonthly: 7,
    perCreditLabel: '$0.14 per credit',
    ctaLabel: 'Choose Basic',
    features: [
      '50 credits every month',
      'Unused credits roll over (up to 2× monthly)',
      '2 GB Data workspace (+3 credits / GB-month)',
      'Job history kept 14 days',
      'My GeoCenter API access · up to 10 API keys',
      'Team members · up to 3 sharing credits',
      'Email support',
    ],
  },
  {
    id: 'standard',
    name: 'Standard',
    creditsLabel: '600 credits / month',
    monthlyCredits: 600,
    conversionsNote: 'about 600–800 typical conversions',
    priceMonthly: 19,
    perCreditLabel: '$0.032 per credit',
    popular: true,
    ctaLabel: 'Choose Standard',
    features: [
      '600 credits every month',
      'Unused credits roll over (up to 2× monthly)',
      '15 GB Data workspace (+3 credits / GB-month)',
      'Job history kept 30 days',
      'My GeoCenter API access · up to 15 API keys',
      'Team members · up to 6 sharing credits',
      'Priority processing & email support',
    ],
  },
  {
    id: 'premium',
    name: 'Premium',
    creditsLabel: '12,000 credits / month',
    monthlyCredits: 12000,
    conversionsNote: 'about 12,000+ typical conversions',
    priceMonthly: 49,
    perCreditLabel: '$0.0041 per credit',
    ctaLabel: 'Choose Premium',
    features: [
      '12,000 credits every month',
      'Unused credits roll over (up to 2× monthly)',
      '75 GB Data workspace (+3 credits / GB-month)',
      'Job history kept 60 days',
      'My GeoCenter API access · up to 30 API keys',
      'Team members · up to 20 sharing credits',
      'Highest priority limits & priority support',
    ],
  },
];

export const PAYG_PACK = {
  id: 'payg',
  name: 'Pay-As-You-Go Pack',
  credits: 25,
  price: 5,
  perCredit: '$0.20 per credit',
  note: 'One-time purchase · credits never expire · ideal for occasional use',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function estimateConversionCost(params: {
  dataType: 'vector' | 'raster' | 'vector+raster';
  sizeBytes?: number;
  sourceFormat?: string;
  targetFormat?: string;
  reprojecting?: boolean;
}): number {
  const sizeMB = Math.max(0, (params.sizeBytes ?? 0) / (1024 * 1024));
  const src = (params.sourceFormat ?? '').toLowerCase();
  const tgt = (params.targetFormat ?? '').toLowerCase();

  if (params.dataType === 'raster') {
    let cost = 1.0 + sizeMB * 0.035;
    if (params.reprojecting) cost += 0.25;
    return round2(cost);
  }

  let cost = 0.75 + sizeMB * 0.018;
  if (src.includes('dxf') || src.includes('dwg') || src.includes('dgn') || tgt === 'dxf') {
    cost += 0.1;
  }
  if (tgt === 'kmz') {
    cost += 0.25;
  }
  if (params.reprojecting) {
    cost += 0.15;
  }
  return round2(cost);
}

export function estimatePhotosCost(photoCount: number): number {
  if (photoCount <= 0) return 0;
  if (photoCount <= 25) return 0.4;
  if (photoCount <= 100) return 0.8;
  if (photoCount <= 500) return 1.5;
  if (photoCount <= 1000) return 2.5;
  return 4.0;
}

export const MAP_EXPORT_COST = 0.25;
export const CLOUD_SAVE_COST = 0.25;
export const ENERGY_SEARCH_COST = 0.5;
export const FEATURE_WORKSPACE_COST = 0.25;
export const FEATURE_EXPORT_COST = 0.5;
export const LSD_MAP_LOOKUP_COST = 0.25;

export function estimateCombineCost(layerCount: number, totalSizeBytes = 0): number {
  if (layerCount < 2) return 0;
  const sizeMB = Math.max(0, totalSizeBytes / (1024 * 1024));
  return round2(0.5 + sizeMB * 0.015 + Math.max(0, layerCount - 2) * 0.1);
}

export function estimateSurveyToolCost(rowCount: number): number {
  if (rowCount <= 25) return 0.25;
  if (rowCount <= 150) return 0.5;
  if (rowCount <= 500) return 0.85;
  return 1.25;
}
