import { OPERATIONS_PER_MINUTE } from './kinetics';

const namespace = 'createdieselgenerators:';
const plantOil = { normal: [74, 2048], modular: [74, 2560], huge: [192, 4096], burner: .5 } as const;

// Fuel registry JSON in Create Diesel Generators 1.3.16. Tuples are RPM and total SU.
export const DIESEL_FUELS = [
  { item: 'fluid:' + namespace + 'diesel', normal: [96, 6144], modular: [96, 8192], huge: [224, 16384], burner: .6 },
  { item: 'fluid:' + namespace + 'gasoline', normal: [96, 4096], modular: [96, 6144], huge: [224, 12288], burner: 1.1 },
  { item: 'fluid:' + namespace + 'biodiesel', normal: [96, 4096], modular: [96, 6144], huge: [224, 12288], burner: .5 },
  { item: 'fluid:' + namespace + 'ethanol', normal: [96, 2048], modular: [96, 3072], huge: [192, 6144], burner: .9 },
  { item: 'fluid:' + namespace + 'plant_oil', ...plantOil },
  { item: 'fluid:createaddition:seed_oil', ...plantOil },
] as const;

export type DieselFuel = typeof DIESEL_FUELS[number];
export type DieselEngine = 'normal' | 'modular' | 'huge';
export const DIESEL_GENERATORS = [
  { id: 'diesel', label: 'Diesel Engine', rpm: DIESEL_FUELS[0].normal[0], su: DIESEL_FUELS[0].normal[1] },
  { id: 'large-diesel', label: 'Large Diesel Engine', rpm: DIESEL_FUELS[0].modular[0], su: DIESEL_FUELS[0].modular[1] },
  { id: 'huge-diesel', label: 'Huge Diesel Engine', rpm: DIESEL_FUELS[0].huge[0], su: DIESEL_FUELS[0].huge[1] },
] as const;

export function dieselEngineType(id: string): DieselEngine | undefined {
  switch (id) {
    case 'diesel': return 'normal';
    case 'large-diesel': return 'modular';
    case 'huge-diesel': return 'huge';
    default: return undefined;
  }
}

export function dieselPower(fuel: DieselFuel, engine: DieselEngine, blocks: number, signal: number, turbo: boolean) {
  const throttle = (15 - Math.trunc(signal)) / 15;
  const boost = turbo && engine !== 'huge' ? 2 : 1;
  const sections = engine === 'modular' ? Math.trunc(blocks) : 1;
  const [rpm, su] = fuel[engine];
  return {
    rpm: rpm * throttle * boost,
    su: su * sections * throttle * (engine === 'huge' ? throttle : boost),
    fuelRate: throttle ? .05 * (.25 + .75 * throttle) * sections * OPERATIONS_PER_MINUTE : 0,
  };
}

export function dieselBurner(fuel: DieselFuel, valve: number, signal: number) {
  const opening = Math.max(valve / 100, Math.trunc(signal) * 4);
  const heat = opening ? (opening + 1) * fuel.burner : 0;
  return {
    state: heat >= 1.8 ? 'Superheated' : heat >= 1.2 ? 'Heated' : heat >= 1 ? 'Smouldering' : 'Unheated',
    boiler: Math.trunc(Math.min(2, heat)),
    fuelRate: Math.min(1, opening / 10) * OPERATIONS_PER_MINUTE,
  };
}

export function pumpjackTicks(rpm: number): number {
  if (rpm < 8) return Infinity;
  const step = Math.fround(Math.min(rpm, 64) / 10);
  let angle = 0;
  let ticks = 0;
  while (angle < 359) {
    angle = Math.fround(angle + step);
    ticks++;
  }
  return ticks;
}

export function pumpjackYield(head: number, link: number, large: boolean): number {
  const ratio = Math.fround(Math.trunc(head) / Math.trunc(link));
  return Math.trunc(Math.fround(1000 * ratio)) * (large ? 2 : 1);
}

export function bulkFermentingTicks(duration: number, width: number, height: number): number {
  return 1 + Math.ceil(duration / Math.ceil(Math.sqrt(width * height)));
}
