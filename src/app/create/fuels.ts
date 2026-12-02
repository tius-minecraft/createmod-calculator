import type { AddonId } from './addons';
import { materialAddon } from './addons';
import { DIESEL_FUELS } from './diesel';
import { PORTABLE_ENGINE_FUELS } from './kinetics';

export interface FuelOption {
  item: string;
  label?: string;
}

const LIQUID_BURNER_FUELS = [
  { item: 'fluid:createaddition:bioethanol', ticks: 24000, heat: 'Superheated' },
  { item: 'fluid:minecraft:lava', ticks: 20000, heat: 'Heated' },
  { item: 'fluid:createaddition:seed_oil', ticks: 4800, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:diesel', ticks: 24000, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:biodiesel', ticks: 24000, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:gasoline', ticks: 24000, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:ethanol', ticks: 8000, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:plant_oil', ticks: 4800, heat: 'Heated' },
  { item: 'fluid:createdieselgenerators:crude_oil', ticks: 9600, heat: 'Heated' },
] as const;

export const LEGACY_LIQUID_FUELS = LIQUID_BURNER_FUELS.slice(0, 2).map(fuel => fuel.item);
export const LEGACY_PORTABLE_FUELS = PORTABLE_ENGINE_FUELS.slice(0, 4).map(fuel => fuel.item);

function availableFuels<T extends FuelOption>(options: readonly T[], addons: readonly AddonId[]): T[] {
  return options.filter(fuel => {
    const addon = materialAddon(fuel.item);
    return !addon || addons.includes(addon);
  });
}

export const portableFuels = (addons: readonly AddonId[]) => availableFuels(PORTABLE_ENGINE_FUELS, addons);
export const liquidBurnerFuels = (addons: readonly AddonId[]) => availableFuels(LIQUID_BURNER_FUELS, addons);
export const dieselFuels = (addons: readonly AddonId[]) => availableFuels(DIESEL_FUELS, addons);

export function blazeFuels(addons: readonly AddonId[]) {
  return portableFuels(addons).map(fuel => fuel.item === 'create:blaze_cake'
    ? { ...fuel, ticks: 3200, heat: 'Superheated' }
    : { ...fuel, heat: 'Heated' });
}
