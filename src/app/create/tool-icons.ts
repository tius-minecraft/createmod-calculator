import type { Machine } from './recipes';

export const MACHINE_ICONS: Partial<Record<Machine, string>> = {
  drill: 'drill',
  press: 'press',
  compacting: 'press',
  mixer: 'mixer',
  millstone: 'millstone',
  crushing: 'crushing',
  saw: 'saw',
  deployer: 'deployer',
  crafter: 'crafter',
  spout: 'spout',
  drain: 'item-drain',
  splashing: 'fan',
  haunting: 'fan',
  fan_blasting: 'fan',
  fan_smoking: 'fan',
  sequence: 'precision-mechanism',
  rolling: 'rolling-mill',
  charging: 'tesla-coil',
  pumpjack: 'pumpjack-crank',
  distillation: 'distillation-controller',
  basin_fermenting: 'basin-lid',
  bulk_fermenting: 'bulk-fermenter',
  casting: 'spout',
};

export function iconPath(icon: string): string {
  return 'assets/icons/' + icon + '.png';
}
