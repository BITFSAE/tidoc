export interface RailwayFacts {
  passenger_name?: string;
  departure_station?: string;
  arrival_station?: string;
  travel_date?: string;
  departure_time?: string;
  train_number?: string;
  seat_class?: string;
  carriage?: string;
  seat_number?: string;
  ticket_number?: string;
  business_type?: string;
  [key: string]: string | undefined;
}

export interface RailwayEntry {
  id?: string;
  invoice_type?: string;
  total?: string | number | null;
  invoice_date?: string;
  invoice_no?: string;
  profile_id?: string;
  buyer_tax_id?: string;
  railway?: RailwayFacts | null;
}

export interface RailwayFilterOptions {
  has_railway?: boolean;
  has_general?: boolean;
  passenger_names?: string[];
  departure_stations?: string[];
  arrival_stations?: string[];
}

export interface RailwayFilterConditions {
  passenger_name?: string;
  railway_business_type?: string;
  departure_station?: string;
  arrival_station?: string;
  travel_date_from?: string;
  travel_date_to?: string;
  train_number?: string;
  invoice_type?: string;
  [key: string]: unknown;
}

export const RAILWAY_BUSINESS_OPTIONS = [
  { value: 'sale', label: '乘车票' },
  { value: 'refund', label: '退票费' },
  { value: 'unknown', label: '未识别' },
] as const;

export const RAILWAY_FILTER_IDS = [
  'filterPassenger',
  'filterRailwayBusiness',
  'filterDeparture',
  'filterArrival',
  'filterTravelFrom',
  'filterTravelTo',
] as const;

export type RailwayBarFieldId = (typeof RAILWAY_FILTER_IDS)[number];
