import { reactive } from 'vue';
import { RAILWAY_FILTER_IDS, type RailwayBarFieldId } from './types';

export interface RailwayBarState {
  mounted: boolean;
  invoiceType: string;
  values: Record<RailwayBarFieldId, string>;
  passengerOptions: string[];
  passengerRetained: string;
  passengerMissing: boolean;
  departureOptions: string[];
  departureRetained: string;
  arrivalOptions: string[];
  arrivalRetained: string;
  allowedBusinessTypes: string[] | null;
}

export interface RailwayDisplayInput {
  hasRailway?: boolean;
  hasGeneral?: boolean;
  viewTypesKnown?: boolean;
  viewHasRailway?: boolean;
  viewHasGeneral?: boolean;
  groupBy?: string;
  sortField?: string;
  trainFilter?: string;
}

export interface RailwayDisplayState {
  hasConditions: boolean;
  active: boolean;
  available: boolean;
  viewHasRailway: boolean;
  viewHasGeneral: boolean;
  showTypeChip: boolean;
  showRailwayGroup: boolean;
  filtersEligible: boolean;
  showTravelSort: boolean;
}

export const railwayBarState = reactive<RailwayBarState>({
  mounted: false,
  invoiceType: '',
  values: {
    filterPassenger: '',
    filterRailwayBusiness: '',
    filterDeparture: '',
    filterArrival: '',
    filterTravelFrom: '',
    filterTravelTo: '',
  },
  passengerOptions: [],
  passengerRetained: '',
  passengerMissing: false,
  departureOptions: [],
  departureRetained: '',
  arrivalOptions: [],
  arrivalRetained: '',
  allowedBusinessTypes: null,
});

export function deriveRailwayDisplayState(input: RailwayDisplayInput): RailwayDisplayState {
  const scopeHasRailway = !!input.hasRailway;
  const scopeHasGeneral = input.hasGeneral !== false;
  const viewHasRailway = input.viewTypesKnown ? !!input.viewHasRailway : scopeHasRailway;
  const viewHasGeneral = input.viewTypesKnown ? !!input.viewHasGeneral : scopeHasGeneral;
  const hasConditions = Boolean(
    input.trainFilter || RAILWAY_FILTER_IDS.some((id) => Boolean(railwayBarState.values[id])),
  );
  const filterType = railwayBarState.invoiceType;
  const active = Boolean(filterType) || hasConditions;
  const available = scopeHasRailway || active || input.groupBy === 'passenger' || input.groupBy === 'corridor';
  const showRailwayGroup = viewHasRailway || input.groupBy === 'passenger' || input.groupBy === 'corridor';
  const showTypeChip = Boolean(filterType) || (scopeHasRailway && scopeHasGeneral && viewHasRailway && viewHasGeneral);
  const filtersEligible = (viewHasRailway || filterType === 'railway' || hasConditions) && filterType !== 'general';
  const showTravelSort = viewHasRailway || input.sortField === 'travel_date';
  return {
    hasConditions,
    active,
    available,
    viewHasRailway,
    viewHasGeneral,
    showTypeChip,
    showRailwayGroup,
    filtersEligible,
    showTravelSort,
  };
}
