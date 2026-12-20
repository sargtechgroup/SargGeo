import { useMemo, useState } from 'react';
import {
  BookOpen,
  HelpCircle,
  Search,
  ChevronDown,
  ArrowRight,
  ArrowLeftRight,
  Map as MapIcon,
  CloudSnow,
  Grid2x2,
  Navigation,
  Calculator,
  Users,
  Truck,
  ShieldAlert,
  DollarSign,
  Building2,
  Smartphone,
  MessageSquare,
  CheckCircle2,
  Layers,
} from 'lucide-react';

interface HelpFaqPageProps {
  onNavigateTab: (tab: string) => void;
  onOpenGeoDude: () => void;
  deliveryActive: boolean;
}

type CategoryId =
  | 'all'
  | 'converter'
  | 'map'
  | 'weather'
  | 'lsd'
  | 'gps'
  | 'delivery'
  | 'account';

interface GuideSection {
  id: string;
  category: Exclude<CategoryId, 'all'>;
  badge: string;
  title: string;
  summary: string;
  icon: typeof MapIcon;
  actionLabel: string;
  actionTab: string;
  requiresDelivery?: boolean;
  steps: { title: string; detail: string }[];
  tips?: string[];
}

interface FaqItem {
  id: string;
  category: Exclude<CategoryId, 'all'>;
  question: string;
  answer: string;
}

const CATEGORIES: { id: CategoryId; label: string }[] = [
  { id: 'all', label: 'All Guides' },
  { id: 'converter', label: 'GIS Converter' },
  { id: 'map', label: 'Live Map & Layers' },
  { id: 'weather', label: 'Weather, Snow & 511' },
  { id: 'lsd', label: 'LSD & Survey' },
  { id: 'gps', label: 'GPS, Offline & Phone' },
  { id: 'delivery', label: 'Delivery & Dispatch' },
  { id: 'account', label: 'Accounts & Billing' },
];

const GUIDES: GuideSection[] = [
  {
    id: 'guide-converter',
    category: 'converter',
    badge: '66 Active Instant Formats',
    title: 'GIS, CAD, GPS & Raster File Converter',
    summary:
      'Convert Shapefiles, KML/KMZ, GPX, GeoJSON, DXF, CSV/Excel, GeoTIFF, and more right in your browser with automatic CRS reprojection.',
    icon: ArrowLeftRight,
    actionLabel: 'Open Converter',
    actionTab: 'converter',
    steps: [
      {
        title: '1. Drop or browse your geospatial files',
        detail:
          'Drag and drop single files, multi-part ESRI Shapefiles (.shp + .dbf + .shx + .prj or a .shp.zip), KML/KMZ, GPX, GeoJSON, DXF, or XY spreadsheets into the Converter upload box.',
      },
      {
        title: '2. Choose optional Auto-LSD enrichment',
        detail:
          'When importing a file onto the map, an import modal lets you choose whether to enrich points with Canadian ATS LSD values (0.25 cr per conversion) or import without LSD at no extra charge.',
      },
      {
        title: '3. Organize datasets & inspect attributes',
        detail:
          'Datasets in your Data Workspace are grouped by their associated Project Name. Click Wizard to clean/map columns, check Folder/JSON mismatches, or click Map to view every feature immediately.',
      },
      {
        title: '4. Pick target CRS & export format',
        detail:
          'Select any of 7,000+ EPSG Coordinate Reference Systems (e.g., WGS 84, NAD83 UTM Zones 9–14) and export directly to GeoJSON, KMZ, KML, GPX, CSV, WKT, DXF, or binary ESRI Shapefile (.shp.zip).',
      },
    ],
    tips: [
      'Use the Formats tab to see every active Instant read/write format and multi-file ZIP requirement.',
      'You can remove individual datasets from the workspace at any time without losing your saved cloud projects.',
    ],
  },
  {
    id: 'guide-map',
    category: 'map',
    badge: 'Full-Screen Interactive Map',
    title: 'Live Map Viewer, Folders, Drawing & Trail Editing',
    summary:
      'View wells, pipelines, ships, and land boundaries; organize layers into nested folders; sketch points/lines; and edit GPS tracks online.',
    icon: MapIcon,
    actionLabel: 'Open Live Map',
    actionTab: 'map',
    steps: [
      {
        title: '1. Open the Options / Layers Menu',
        detail:
          'Tap the bottom-center Options button on mobile (or the floating menu controls on desktop) to switch basemaps, toggle overlays, and manage your loaded layers.',
      },
      {
        title: '2. Create Custom Folders & Subfolders',
        detail:
          'In the Layers panel, create nameable main folders and unlimited nested subfolders to group wells, pipelines, tracks, and photos cleanly. Click any layer to slide open and inspect all features (not just the first 5).',
      },
      {
        title: '3. Draw Points, Lines & Attach Field Photos',
        detail:
          'Drop named points, sketch lines/polygons, customize line colors and icons, and attach photos straight from your phone camera or computer. Every point automatically shows Lat/Lon, UTM Northing/Easting, DEM Elevation, and Canadian LSD.',
      },
      {
        title: '4. Edit GPS Trails Online & Save to Cloud Projects',
        detail:
          'If a recorded GPS track has a bad spike or missed turn, click Edit Trail on the web map to add or remove vertices, then save or update your cloud Project so it stays synced across phone and desktop.',
      },
    ],
    tips: [
      'Click any feature or point to open a 1-tap "Drive to LSD / Navigate" button for Apple Maps, Google Maps, or Waze.',
      'Set your Default Map Center & Zoom inside Profile so the map always opens on your operating region.',
    ],
  },
  {
    id: 'guide-weather',
    category: 'weather',
    badge: 'Free Live Overlays',
    title: 'Live Wind, Snow Depth, Wildfires, 511 Highway Cams & Land',
    summary:
      'Real-time Windy-style flowing wind vectors, hover snow depths, active wildfire hotspots, highway cameras, and Crown/Reserve land overlays.',
    icon: CloudSnow,
    actionLabel: 'Open Weather Map',
    actionTab: 'map',
    steps: [
      {
        title: '1. Toggle Compressed Weather Controls',
        detail:
          'Inside the Map options menu, expand the Weather section to toggle Flowing Wind Vectors, Storm Radar & Alerts, and Live Snow Depth coverage.',
      },
      {
        title: '2. Hover for Live Snow Depth (cm / in)',
        detail:
          'With Live Snow Coverage enabled, hover or tap anywhere on the map to read the live snow depth in centimetres and inches along with wind speed and direction.',
      },
      {
        title: '3. Check Wildfires & Highway Cameras',
        detail:
          'Turn on NASA FIRMS + Canada CWFIS Wildfires for active hotspots and smoke, or enable Live Road Conditions & Highway Cams (Alberta 511, DriveBC, SK Highway Hotline, Calgary Traffic Cams) to view live camera snapshots right on the map.',
      },
      {
        title: '4. Customize Land & Asset Overlay Colors',
        detail:
          'Pick custom colors for Crown Land, Freehold, Indigenous Reserves, Wells, Pipelines, Cell Towers, and Live AIS Ships — the map updates immediately in your chosen colors.',
      },
    ],
  },
  {
    id: 'guide-lsd',
    category: 'lsd',
    badge: 'ATS v4.1 • 8 Calculators',
    title: 'Canadian LSD ↔ GPS, Land Titles & Survey Geodesy',
    summary:
      'Exact Western Canadian ATS/DLS Legal Subdivision conversions, blue LSD grid boxes, SPIN2 links, elevation profiles, and survey tools.',
    icon: Grid2x2,
    actionLabel: 'Open LSD Converter',
    actionTab: 'lsd',
    steps: [
      {
        title: '1. Convert Single or Bulk LSDs ↔ GPS',
        detail:
          'Enter any Alberta, Saskatchewan, Manitoba, or BC Peace River LSD (e.g., 8-5-53-24-W4) to get exact center coordinates, section bounds, and a 1-click button to plot the blue ATS LSD box onto the map.',
      },
      {
        title: '2. Right-Click Anywhere on the Map for Instant LSD',
        detail:
          'Right-click (or long-press on mobile) any point on the Live Map to see its exact LSD, Lat/Lon, UTM Northing/Easting, DEM elevation, and direct Private Land Title / SPIN2 lookup link.',
      },
      {
        title: '3. Run Survey & Geodesy Calculations',
        detail:
          'Open the Survey tab for millimeter-accurate Lat/Lon ↔ UTM, Great-Circle Chainage, DMS ↔ DD, Bearing/Distance Line Projections, Bulk Chainage Fill, and NOAA Solar azimuth/elevation calculators.',
      },
      {
        title: '4. Generate Pipeline Elevation Profiles & Plot EXIF Photos',
        detail:
          'Click any line on the map to generate an interactive DEM Elevation Profile (distance, elevation gain/loss, max grade %). Use the Photos tab to extract EXIF/XMP GPS metadata from field photos (or stamp your current GPS if metadata is missing).',
      },
    ],
  },
  {
    id: 'guide-gps',
    category: 'gps',
    badge: 'Online & Offline PWA',
    title: 'Live GPS Recorder, Offline Mode & Online Users Tracking',
    summary:
      'Record lease roads and right-of-ways with or without cell service, go online for live crew tracking, and inspect teammate telemetry.',
    icon: Navigation,
    actionLabel: 'Launch GPS Map',
    actionTab: 'map',
    steps: [
      {
        title: '1. Install as a Phone App (PWA)',
        detail:
          'On iPhone (Safari → Share → Add to Home Screen) or Android (Chrome → Install App), install My GeoCenter so it runs full-screen with offline map caching and instant GPS controls.',
      },
      {
        title: '2. Tap "Go Online" for Live Background Presence',
        detail:
          'Tap the 1-tap Go Online button on the map to broadcast your live location, speed, posted speed limit, heading, and current LSD to approved teammates and dispatchers — even when switching apps.',
      },
      {
        title: '3. Record Tracks & Photo Pins Offline',
        detail:
          'Hit Record directly on the map screen (no blocking modal) to log GPS breadcrumbs, drop named pins, and take geotagged field photos. If you lose cell service, drafts save safely on your phone and auto-sync to the cloud the moment signal returns.',
      },
      {
        title: '4. Inspect Online Users & Live Trails',
        detail:
          'Tap the floating Online Users pill on the map to see connected teammates and same-company crew members. Click any user to inspect their live speed, posted speed limit, heading, LSD, DEM elevation, UTM coordinates, and approved saved lines.',
      },
    ],
  },
  {
    id: 'guide-delivery',
    category: 'delivery',
    badge: 'Paid Monthly Module',
    title: 'Delivery & Hotshot Dispatch Module (Map, Pricing, Placards & SDS)',
    summary:
      'Full company dispatch suite: Address/GPS/LSD map dispatching, real road-network routing, custom per-km/mile rate cards, TDG placards, SDS sheets, phone pickup alerts, and invoicing.',
    icon: Truck,
    actionLabel: 'Open Delivery Map',
    actionTab: 'delivery_map',
    requiresDelivery: true,
    steps: [
      {
        title: '1. Activate for Your Company — Team Members Join Automatically',
        detail:
          'Company owners activate Starter ($49/mo for 2 users) or Fleet Pro ($149/mo for 6 users) once. Any driver, hotshot operator, or dispatcher added under Delivery Personnel, linked to the same company/organization, or connected via Account Connect gets automatic access to the Delivery Dashboard without activating a personal plan.',
      },
      {
        title: '2. Configure Company Pricing & Rate Card (/km or /mile)',
        detail:
          'Open Dispatch Board → Company Pricing to switch between Per KM or Per Mile, set your Distance, Hourly, Base Flat Fee, and Tax rates, toggle each rate Active or Off, and add toggleable Surcharges (Fuel %, Rush/Hotshot, After-Hours) or Custom Pricing items.',
      },
      {
        title: '3. Dispatch from the Delivery Map with Real Road Routing',
        detail:
          'Pin Pickup and Dropoff by street address, GPS coordinates, Canadian LSD, or clicking directly on the Delivery Map. My GeoCenter calculates real highway/road driving km and hours (not crow-flies), lets you flag TDG Placards Required + attach SDS Sheets (PDF/image/URL), and dispatches straight to an online driver.',
      },
      {
        title: '4. Instant Phone Pickup Popup & Live Dispatcher Confirmation',
        detail:
          'When assigned, the driver gets a chime, vibration, and full-screen Pickup Assigned popup on their phone showing Pickup/Dropoff, Placards Required warnings, and 1-tap Open SDS buttons. When they tap Accept & Start Pickup, the dispatcher immediately sees "Driver Accepted" with the timestamp on the Dispatch Board and Delivery Map.',
      },
      {
        title: '5. Full-Screen PWA Map, Active Deliveries & Company Client Portal',
        detail:
          'On mobile/PWA, the Delivery Map stays 100% full-screen with a floating Information button and a clickable Active Deliveries pill (Fit Route, Pickup, Dropoff, Navigate, Delivered). Clients can use the Company Portal to submit delivery requests with live company-rate quotes, review saved cost history, print invoices, and 1-click Re-Order.',
      },
    ],
    tips: [
      'When Delivery Mode is active, signing in lets you choose between the GeoCenter Console and Delivery Console right away.',
      'Click Map or Driver on any delivery card to jump directly to that location on the Delivery Map.',
    ],
  },
  {
    id: 'guide-account',
    category: 'account',
    badge: 'Team Sync & Profiles',
    title: 'Account Connect, Cloud Projects, Custom Menus & GEO Dude',
    summary:
      'Link teammates by email or UUID, customize your left navigation sidebar, manage credits, and ask GEO Dude for instant help or conversions.',
    icon: Users,
    actionLabel: 'Open Account Connect',
    actionTab: 'connect',
    steps: [
      {
        title: '1. Link Teammates via Account Connect',
        detail:
          'Open the Connect tab and enter a teammate’s email address or Account UUID. Once accepted, you can share Map Layers, Saved LSDs, Cloud Projects, Field Notes, and live GPS tracking.',
      },
      {
        title: '2. Customize Your Sidebar & Profile Map Center',
        detail:
          'Click the pencil icon in the left sidebar to rename menu headers, create custom headers, or move tools between groups. Open your Profile modal to set your Default Map Center, Zoom, Organization, and view your Active Plan & Modules.',
      },
      {
        title: '3. Use GEO Dude for Site Help & Quick Conversions',
        detail:
          'Click GEO Dude in the left sidebar to ask how any feature works or run quick coordinate/LSD conversions inside chat (paid conversions clearly show the credit button before charging).',
      },
    ],
  },
];

const FAQS: FaqItem[] = [
  {
    id: 'faq-team-free',
    category: 'delivery',
    question: 'Do my drivers or team members have to activate or pay for the Delivery Module?',
    answer:
      'No. Only the company owner activates the Delivery Module once (or an admin enables it). Any user added under Delivery & Hotshot Personnel, linked under the same Company/Organization in their profile, connected via Account Connect, or assigned to a delivery automatically gets full access to the Delivery Dashboard, Delivery Map, and mobile PWA Delivery dock without activating anything.',
  },
  {
    id: 'faq-phone-popup',
    category: 'delivery',
    question: 'How does the phone popup work when I assign a pickup to a team member?',
    answer:
      'As soon as you dispatch or reassign a job to a team member, their phone/browser polls within seconds, plays a dispatch chime, vibrates, and displays a high-priority "New Pickup Assigned" popup with the Pickup/Dropoff address & LSD, TDG Placards Required warning banner, 1-tap SDS Sheet viewer, Navigate button, and "Accept & Start Pickup". The moment they tap Accept, your Dispatch Board and Delivery Map update to show "Driver Accepted" with the exact time.',
  },
  {
    id: 'faq-placards-sds',
    category: 'delivery',
    question: 'How do TDG Placards Required and SDS Sheets work on deliveries?',
    answer:
      'When creating a delivery (from the Dispatch Board, Delivery Map, or Company Client Portal), toggle "TDG / Hazmat Placards Required" ON, tap any TDG class chips (e.g., Class 3 Flammable Liquid, Class 2.3 Toxic Gas / H2S) or type custom UN numbers, and upload up to 6 SDS sheets (PDF, image, or document up to 2.5 MB each) or paste an SDS URL. Placard warnings and clickable SDS buttons appear on the driver’s phone popup, the Dispatch Board, the Delivery Map, and printable invoices.',
  },
  {
    id: 'faq-pricing-km-mile',
    category: 'delivery',
    question: 'Can our company bill per mile instead of per km, or turn off hourly/tax rates?',
    answer:
      'Yes. Open Dispatch Board → Company Pricing to switch between Per KM and Per Mile. Every rate (Distance, Hourly, Base Flat Fee, Tax/GST), every Surcharge (Fuel %, Rush/Hotshot, After-Hours, or custom), and every Custom Pricing item has its own Active / Off toggle. Only active items are included in live Dispatch quotes and Company Client Portal quotes.',
  },
  {
    id: 'faq-road-routing',
    category: 'delivery',
    question: 'Are delivery kilometres and driving hours calculated as the crow flies or by real roads?',
    answer:
      'Real GPS road network routing. My GeoCenter uses live highway/road routing (OSRM) to draw the actual road polyline between Pickup and Dropoff and calculate real driving kilometres and hours — falling back cleanly to a road-adjusted estimate only if offline.',
  },
  {
    id: 'faq-pwa-map-info',
    category: 'delivery',
    question: 'On my phone (PWA), how do I see delivery details while keeping the Delivery Map full-screen?',
    answer:
      'The Delivery Map stays 100% full-screen on mobile/PWA. Tap the blue "Information" button at the top-left of the map to slide open the full Dispatch & Job Info panel, or tap the top-right "Active Deliveries" pill to view all active jobs with 1-tap Fit Route, Pickup, Dropoff, Navigate, and Delivered buttons.',
  },
  {
    id: 'faq-offline-gps',
    category: 'gps',
    question: 'Can I record GPS tracks and field photos when I have no cell service?',
    answer:
      'Yes. Tap Record on the Live Map before or after leaving cell coverage. Your GPS breadcrumbs, dropped pins, auto-LSDs, and field photos are stored locally on your device, and cached map tiles continue displaying offline. As soon as your phone reconnects, your saved tracks sync automatically to your cloud account.',
  },
  {
    id: 'faq-online-users',
    category: 'gps',
    question: 'Why does "Online Users" show 0 online even though my teammate is logged in?',
    answer:
      'To see each other in Online Users, both accounts must either be linked via Account Connect (accepted) or share the exact same Company/Organization name in their Profile, and the field user should tap "Go Online" on the map (or be actively using the app within the last 10 minutes).',
  },
  {
    id: 'faq-photo-exif',
    category: 'gps',
    question: 'Why did my uploaded photo say 0 GPS metadata, and how do I plot it?',
    answer:
      'Many messaging apps (SMS, WhatsApp, Messenger) and some phone privacy settings strip EXIF GPS tags when sharing photos. If a photo has no embedded GPS metadata, My GeoCenter charges 0 credits and lets you click "Use Current GPS" or attach the photo directly to any point on the Live Map.',
  },
  {
    id: 'faq-snow-weather',
    category: 'weather',
    question: 'How do I see live snow depth, wind direction, and highway cameras?',
    answer:
      'Open the Live Map → Options → Weather & Live Overlays. Enable Live Snow Coverage to hover anywhere for live snow depth (cm/in), Flowing Wind for Windy-style wind arrows & speed, Storm Radar for active cells/alerts, and Highway Cams & Road Conditions for Alberta 511, DriveBC, SK Highway Hotline, and Calgary traffic cameras.',
  },
  {
    id: 'faq-lsd-cost',
    category: 'lsd',
    question: 'How much does LSD conversion or file conversion cost?',
    answer:
      'Standard conversions cost 0.25 credits per conversion, and empty searches (like a well/pipeline search returning 0 results or a photo with no GPS) cost 0 credits. When importing a file onto the map, you can choose in the import modal whether to add auto-LSD enrichment or import without LSD. Live weather, snow depth, wind, wildfires, highway cams, cell towers, and AIS ships are free overlays.',
  },
  {
    id: 'faq-formats',
    category: 'converter',
    question: 'Which GIS, CAD, GPS, and Raster formats are active right now?',
    answer:
      '66 Instant formats are active directly in the converter — including ESRI Shapefile (.shp.zip read & binary write), GeoJSON, KML, KMZ, GPX, DXF, CSV/Excel/ODS with XY or WKT, GeoTIFF, PNG/JPG with world files, TopoJSON, FlatGeobuf, GML, NMEA, IGC, and more. Open the Formats tab for the complete searchable table.',
  },
  {
    id: 'faq-default-center',
    category: 'account',
    question: 'How do I make the map always open on my city or work area?',
    answer:
      'Click your Profile icon in the top/sidebar, scroll to "Default Map Center & Zoom", pick a quick preset (Edmonton, Calgary, Red Deer, Fort McMurray, Regina, Vancouver, etc.) or click "Use My GPS", adjust your preferred zoom slider, and click Save Profile.',
  },
  {
    id: 'faq-folders-persist',
    category: 'map',
    question: 'Do my map folders, drawn points, and custom colors save across refreshes?',
    answer:
      'Yes. Your active layers, folders, subfolders, custom overlay colors, and drawn points persist automatically in your browser, and when signed in you can save them into Cloud Projects in the Workbench so they sync across your phone and computer.',
  },
];

export function HelpFaqPage({ onNavigateTab, onOpenGeoDude, deliveryActive }: HelpFaqPageProps) {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryId>('all');
  const [openFaqIds, setOpenFaqIds] = useState<Record<string, boolean>>({
    'faq-team-free': true,
    'faq-phone-popup': true,
  });

  const toggleFaq = (id: string) => {
    setOpenFaqIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const q = search.trim().toLowerCase();

  const filteredGuides = useMemo(() => {
    return GUIDES.filter((g) => {
      if (activeCategory !== 'all' && g.category !== activeCategory) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.summary.toLowerCase().includes(q) ||
        g.badge.toLowerCase().includes(q) ||
        g.steps.some((s) => s.title.toLowerCase().includes(q) || s.detail.toLowerCase().includes(q))
      );
    });
  }, [activeCategory, q]);

  const filteredFaqs = useMemo(() => {
    return FAQS.filter((f) => {
      if (activeCategory !== 'all' && f.category !== activeCategory) return false;
      if (!q) return true;
      return f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q);
    });
  }, [activeCategory, q]);

  return (
    <div className="space-y-8 pb-12">
      {/* Hero Banner */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-[#0a2f4d] to-sky-900 text-white p-6 sm:p-8 shadow-md border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-extrabold uppercase tracking-wider mb-3">
              <BookOpen className="w-3.5 h-3.5" />
              My GeoCenter Documentation &amp; Help Center
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              Complete Instructions &amp; FAQ
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed">
              Step-by-step guides for every tool on My GeoCenter — GIS &amp; CAD conversion, full-screen mapping, live weather &amp; snow depth, Canadian LSD &amp; survey tools, offline GPS tracking, and the Delivery &amp; Hotshot Dispatch Module.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenGeoDude}
              className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-2 transition"
            >
              <MessageSquare className="w-4 h-4" />
              Ask GEO Dude
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('map')}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold flex items-center justify-center gap-2 transition"
            >
              <MapIcon className="w-4 h-4" />
              Open Live Map
            </button>
          </div>
        </div>

        {/* Search & Category Filter */}
        <div className="mt-6 space-y-3">
          <div className="relative max-w-xl">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search instructions & FAQs (e.g. placards, SDS, offline GPS, LSD, snow, pricing)..."
              className="w-full rounded-xl bg-white text-slate-900 placeholder:text-slate-400 pl-10 pr-4 py-2.5 text-xs sm:text-sm font-medium shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveCategory(c.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  activeCategory === c.id
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'bg-white/10 text-slate-200 hover:bg-white/20'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Feature Capability Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { icon: Layers, label: '66 Instant Formats', sub: 'SHP, KMZ, GPX, DXF, GeoJSON', tab: 'formats' },
          { icon: Smartphone, label: 'Phone PWA & Offline', sub: 'GPS trails & photo pins offline', tab: 'map' },
          { icon: ShieldAlert, label: 'Placards & SDS Ready', sub: 'TDG classes + PDF viewer on phone', tab: deliveryActive ? 'delivery_map' : 'delivery' },
          { icon: DollarSign, label: 'Custom Company Rates', sub: 'Per km/mile, surcharges & toggles', tab: 'delivery' },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigateTab(card.tab)}
              className="text-left rounded-2xl bg-white border border-slate-200 hover:border-sky-300 p-3.5 shadow-2xs hover:shadow-sm transition group"
            >
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center mb-2 group-hover:bg-sky-600 group-hover:text-white transition">
                <Icon className="w-4 h-4" />
              </div>
              <div className="text-xs font-extrabold text-slate-900">{card.label}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{card.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Step-by-Step Instructions Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-sky-600" />
            Step-by-Step Instructions ({filteredGuides.length})
          </h2>
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setActiveCategory('all');
              }}
              className="text-xs font-bold text-sky-600 hover:underline"
            >
              Clear filter
            </button>
          )}
        </div>

        {filteredGuides.length === 0 ? (
          <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
            No instruction guides matched &ldquo;{search}&rdquo;. Try another keyword or ask GEO Dude!
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {filteredGuides.map((guide) => {
              const Icon = guide.icon;
              return (
                <div
                  key={guide.id}
                  className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-sky-50 border border-sky-100 text-sky-600 flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 mb-1">
                            {guide.badge}
                          </span>
                          <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                            {guide.title}
                          </h3>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{guide.summary}</p>

                    <div className="space-y-2.5 pt-1">
                      {guide.steps.map((step) => (
                        <div
                          key={step.title}
                          className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1"
                        >
                          <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                            {step.title}
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed pl-5">
                            {step.detail}
                          </p>
                        </div>
                      ))}
                    </div>

                    {guide.tips && guide.tips.length > 0 && (
                      <div className="rounded-xl bg-sky-50/70 border border-sky-100 p-3 space-y-1">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-800">
                          Pro Tips
                        </div>
                        {guide.tips.map((t) => (
                          <div key={t} className="text-[11px] text-sky-900/90 leading-relaxed">
                            • {t}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 font-medium">
                      Ready to try this tool?
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateTab(
                          guide.requiresDelivery && !deliveryActive ? 'delivery' : guide.actionTab
                        )
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                    >
                      {guide.actionLabel}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Frequently Asked Questions Accordion */}
      <div className="space-y-4 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-sky-600" />
            Frequently Asked Questions ({filteredFaqs.length})
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const allOpen: Record<string, boolean> = {};
                filteredFaqs.forEach((f) => (allOpen[f.id] = true));
                setOpenFaqIds(allOpen);
              }}
              className="text-xs font-bold text-sky-700 hover:underline"
            >
              Expand All
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={() => setOpenFaqIds({})}
              className="text-xs font-bold text-slate-500 hover:underline"
            >
              Collapse All
            </button>
          </div>
        </div>

        {filteredFaqs.length === 0 ? (
          <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
            No FAQs matched &ldquo;{search}&rdquo;.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredFaqs.map((faq) => {
              const isOpen = Boolean(openFaqIds[faq.id]);
              return (
                <div
                  key={faq.id}
                  className={`rounded-2xl bg-white border transition ${
                    isOpen ? 'border-sky-300 shadow-xs' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleFaq(faq.id)}
                    className="w-full px-5 py-3.5 text-left flex items-center justify-between gap-3"
                  >
                    <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180 text-sky-600' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 pt-0 text-xs sm:text-[13px] text-slate-600 leading-relaxed border-t border-slate-100/80">
                      <div className="pt-3">{faq.answer}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Still Need Help Footer Card */}
      <div className="rounded-2xl bg-slate-900 text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1">
          <div className="text-sm font-extrabold flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-400" />
            Need quick help or a live coordinate conversion?
          </div>
          <p className="text-xs text-slate-300">
            Open GEO Dude from the left sidebar anytime to ask questions about My GeoCenter tools or run quick LSD / GPS / UTM conversions.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenGeoDude}
            className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition"
          >
            <MessageSquare className="w-4 h-4" />
            Chat with GEO Dude
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('survey')}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
          >
            <Calculator className="w-4 h-4" />
            Survey Tools
          </button>
        </div>
      </div>
    </div>
  );
}
