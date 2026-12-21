export const DELIVERY_VEHICLE_TYPES = [
  'Car / Sedan',
  'SUV / Crossover',
  'Pickup Truck (1/2 Ton)',
  '3/4 Ton / 1 Ton Hotshot Truck',
  'Cargo Van / Sprinter',
  'Box Van / Cube Van',
  '5 Ton Straight Truck',
  'Flat Deck / Flatbed',
  'Step Deck / Lowboy',
  "Semi / 53' Dry Van",
  'Reefer / Refrigerated',
  'Winch / Picker Truck',
  'Hotshot Gooseneck Trailer',
  'Other',
] as const;

export type DeliveryVehicleType = (typeof DELIVERY_VEHICLE_TYPES)[number] | string;
