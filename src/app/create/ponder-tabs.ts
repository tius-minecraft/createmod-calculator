import type { PonderSelection } from './ponder-frame.component';
import type { Machine } from './recipes';

export const TAB_PONDERS: Readonly<Record<string, PonderSelection | undefined>> = {
  drill: { components: ['mechanical_drill'] },
  mixer: { components: ['mechanical_mixer'] },
  fan: { components: ['encased_fan'] },
  press: { components: ['mechanical_press'] },
  millstone: { components: ['millstone'] },
  crushing: { components: ['crushing_wheel'] },
  belt: { components: ['belt_connector'] },
  saw: { components: ['mechanical_saw'] },
  deployer: { components: ['deployer'] },
  arm: { components: ['mechanical_arm'] },
  crafter: { components: ['mechanical_crafter'] },
  pump: { components: ['mechanical_pump', 'hose_pulley'] },
  spout: { components: ['spout'] },
  sequence: { components: ['deployer', 'mechanical_press', 'spout'], scene: 'deployer/processing' },
  packager: { components: ['packager', 'repackager'] },
  logistics: { components: ['brass_funnel', 'andesite_funnel', 'chute', 'smart_chute', 'item_drain'] },
  'water-wheel': { components: ['water_wheel'] },
  'large-water-wheel': { components: ['large_water_wheel'] },
  windmill: { components: ['windmill_bearing'] },
  'steam-engine': { components: ['steam_engine', 'blaze_burner', 'steam_whistle'] },
  'hand-crank': { components: ['hand_crank'] },
  'valve-handle': { components: ['copper_valve_handle'] },
  'creative-motor': { components: ['creative_motor'] },
  'blaze-burner': { components: ['blaze_burner', 'empty_blaze_burner'] },
  'portable-engine': { components: ['simulated:white_portable_engine'] },
  'electric-motor': { components: ['createaddition:electric_motor'] },
  'rolling-mill': { components: ['createaddition:rolling_mill'] },
  'tesla-coil': { components: ['createaddition:tesla_coil'] },
  alternator: { components: ['createaddition:alternator'] },
  'electric-pump': { components: ['createaddition:electric_pump'] },
  'electrical-logistics': { components: ['createaddition:modular_accumulator', 'createaddition:connector',
    'createaddition:portable_energy_interface'] },
  'liquid-blaze-burner': { components: ['createaddition:straw'] },
  'diesel-engine': { components: ['createdieselgenerators:diesel_engine'] },
  'large-diesel-engine': { components: ['createdieselgenerators:large_diesel_engine'] },
  'huge-diesel-engine': { components: ['createdieselgenerators:huge_diesel_engine'] },
  'diesel-burner': { components: ['createdieselgenerators:burner'] },
  'distillation-tower': { components: ['createdieselgenerators:distillation_controller'] },
  'basin-lid': { components: ['createdieselgenerators:basin_lid'] },
  'bulk-fermenter': { components: ['createdieselgenerators:basin_lid'] },
  pumpjack: { components: ['createdieselgenerators:pumpjack_crank'] },
  'oil-barrel': { components: ['createdieselgenerators:pumpjack_crank', 'fluid_tank'],
    scene: 'createdieselgenerators:pumpjack' },
};

const MACHINES_WITH_CALCULATORS: Partial<Record<Machine, string>> = {
  drill: 'drill', press: 'press', mixer: 'mixer', millstone: 'millstone',
  crushing: 'crushing', saw: 'saw', deployer: 'deployer', crafter: 'crafter', spout: 'spout',
  rolling: 'rolling-mill',
  charging: 'tesla-coil', pumpjack: 'pumpjack', distillation: 'distillation-tower', sequence: 'sequence',
  basin_fermenting: 'basin-lid', bulk_fermenting: 'bulk-fermenter', casting: 'spout',
};

const FAN_PROCESSING = { components: ['encased_fan'], scene: 'fan/processing' };
const STAGE_PONDERS: Partial<Record<Machine, PonderSelection>> = {
  bottomless: { components: ['hose_pulley'], scene: 'hose_pulley/infinite', only: true },
  compacting: { components: ['mechanical_press'], scene: 'mechanical_press/compacting' },
  crystallization: { components: ['aeronautics:levitite_blend_bucket'] },
  drain: { components: ['item_drain'] },
  splashing: FAN_PROCESSING, haunting: FAN_PROCESSING, fan_blasting: FAN_PROCESSING, fan_smoking: FAN_PROCESSING,
};

export function stagePonder(machine: Machine): PonderSelection | undefined {
  const tab = MACHINES_WITH_CALCULATORS[machine];
  return STAGE_PONDERS[machine] ?? (tab ? TAB_PONDERS[tab] : undefined);
}
