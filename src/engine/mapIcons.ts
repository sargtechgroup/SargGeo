import L from 'leaflet';

export type PointIconId =
  | 'pin'
  | 'circle'
  | 'flag'
  | 'star'
  | 'home'
  | 'tree'
  | 'car'
  | 'camera'
  | 'warning'
  | 'info';

export interface LayerStyle {
  color: string;
  weight: number;
  pointIcon: PointIconId;
}

export const COLOR_SWATCHES = [
  { name: 'Blue', hex: '#0284c7' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Orange', hex: '#ea580c' },
  { name: 'Purple', hex: '#7c3aed' },
  { name: 'Pink', hex: '#db2777' },
  { name: 'Gold', hex: '#ca8a04' },
  { name: 'Black', hex: '#0f172a' },
];

export const GOOGLE_POINT_ICONS: {
  id: PointIconId;
  label: string;
  /** 24x24 inner glyph SVG path (white inside colored Google-style pin) */
  innerPath: string;
}[] = [
  {
    id: 'pin',
    label: 'Map Pin',
    innerPath: '<circle cx="12" cy="11" r="3.2" fill="white"/>',
  },
  {
    id: 'circle',
    label: 'Dot',
    innerPath: '<circle cx="12" cy="12" r="4" fill="white"/>',
  },
  {
    id: 'flag',
    label: 'Flag',
    innerPath: '<path d="M9 17V7h6l-1 3 1 3H9" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: 'star',
    label: 'Star',
    innerPath: '<path d="M12 6.8l1.45 2.95 3.25.47-2.35 2.29.55 3.24L12 14.22l-2.9 1.53.55-3.24L7.3 10.22l3.25-.47L12 6.8z" fill="white"/>',
  },
  {
    id: 'home',
    label: 'Building',
    innerPath: '<path d="M7.5 11.5L12 7.5l4.5 4M9 11v4.5h6V11" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: 'tree',
    label: 'Park / Tree',
    innerPath: '<path d="M12 6.8l3.5 5.2h-2l2 3h-7l2-3h-2L12 6.8zM12 15v2.2" fill="white" stroke="white" stroke-width="1.2" stroke-linejoin="round"/>',
  },
  {
    id: 'car',
    label: 'Vehicle',
    innerPath: '<path d="M8 13.5v-2l1.2-2.5h5.6L16 11.5v2M7.5 13.5h9M9 15h.5M14.5 15h.5" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: 'camera',
    label: 'Camera',
    innerPath: '<rect x="7.5" y="9" width="9" height="6.5" rx="1.2" fill="none" stroke="white" stroke-width="1.6"/><circle cx="12" cy="12.2" r="1.6" fill="white"/>',
  },
  {
    id: 'warning',
    label: 'Alert',
    innerPath: '<path d="M12 7.5v4.2M12 14.6h.01" stroke="white" stroke-width="2.1" stroke-linecap="round"/>',
  },
  {
    id: 'info',
    label: 'Info',
    innerPath: '<path d="M12 11v4.2M12 8.2h.01" stroke="white" stroke-width="2.1" stroke-linecap="round"/>',
  },
];

export function renderMarkerSvg(iconId: PointIconId, color: string, size = 30): string {
  const meta = GOOGLE_POINT_ICONS.find((i) => i.id === iconId) ?? GOOGLE_POINT_ICONS[0];
  if (iconId === 'circle') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8" fill="${color}" stroke="white" stroke-width="2.2"/>
    </svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${Math.round(size * 1.25)}" viewBox="0 0 24 30" style="filter:drop-shadow(0 2px 3px rgba(15,23,42,0.35))">
    <path d="M12 1C6.48 1 2 5.48 2 11c0 7.25 10 18 10 18s10-10.75 10-18c0-5.52-4.48-10-10-10z" fill="${color}" stroke="white" stroke-width="1.6"/>
    ${meta.innerPath}
  </svg>`;
}

export function createLeafletPointIcon(iconId: PointIconId, color: string): L.DivIcon {
  if (iconId === 'circle') {
    return L.divIcon({
      className: 'geocenter-custom-pin',
      html: renderMarkerSvg('circle', color, 18),
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      popupAnchor: [0, -10],
    });
  }
  return L.divIcon({
    className: 'geocenter-custom-pin',
    html: renderMarkerSvg(iconId, color, 28),
    iconSize: [28, 35],
    iconAnchor: [14, 34],
    popupAnchor: [0, -32],
  });
}
