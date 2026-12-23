import type { VehicleSpec } from './VehicleSpec';
import { GRAND_TOURER_SPEC } from './specs/grandTourer';
import { OVERLAND_SUV_SPEC } from './specs/overlandSuv';
import { EV_SEDAN_SPEC } from './specs/evSedan';

export type VehicleId = 'gt_coupe' | 'overland_suv' | 'ev_sedan';

export const VEHICLE_SPECS: Record<VehicleId, VehicleSpec> = {
  gt_coupe: GRAND_TOURER_SPEC,
  overland_suv: OVERLAND_SUV_SPEC,
  ev_sedan: EV_SEDAN_SPEC,
};

export const VEHICLE_LIST: VehicleSpec[] = [
  GRAND_TOURER_SPEC,
  OVERLAND_SUV_SPEC,
  EV_SEDAN_SPEC,
];
