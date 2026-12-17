import { reactive } from 'vue';
import type { RailwayBarFieldId } from './types';

export interface RailwayBarState {
  mounted: boolean;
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

export const railwayBarState = reactive<RailwayBarState>({
  mounted: false,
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
