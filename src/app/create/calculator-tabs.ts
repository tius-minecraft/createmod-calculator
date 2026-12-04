import type { CalculatorData } from '../calculator/calculator.model';
import { g_calculatorsData } from '../calculator/constants';
import { ELECTRIC_MOTOR, GENERATORS, PORTABLE_ENGINE } from './kinetics';
import { DIESEL_GENERATORS } from './diesel';
import type { AddonId } from './addons';
import { iconPath } from './tool-icons';

export const ALL_GENERATORS = [...GENERATORS, PORTABLE_ENGINE, ELECTRIC_MOTOR, ...DIESEL_GENERATORS] as const;
export type GeneratorId = typeof ALL_GENERATORS[number]['id'];
export const GENERATOR_ADDONS: Partial<Record<GeneratorId, AddonId>> = {
  portable: 'aeronautics', electric: 'createaddition',
  diesel: 'createdieselgenerators', 'large-diesel': 'createdieselgenerators', 'huge-diesel': 'createdieselgenerators',
};

export const ADDITION_TABS = [
  { id: 'rolling-mill', name: 'Rolling Mill', iconPath: iconPath('rolling-mill'), group: 'processing' },
  { id: 'tesla-coil', name: 'Tesla Coil', iconPath: iconPath('tesla-coil'), group: 'processing' },
  { id: 'alternator', name: 'Alternator', iconPath: iconPath('alternator'), group: 'generators' },
  { id: 'electric-pump', name: 'Electric Pump', iconPath: iconPath('electric-pump'), group: 'logistics' },
  { id: 'electrical-logistics', name: 'Electrical Logistics', caption: 'FE Logistics', iconPath: iconPath('modular-accumulator'), group: 'logistics' },
] satisfies (CalculatorData & { group: string })[];

type OptionalAddonTab = CalculatorData & { addon?: AddonId };

export const DIESEL_TABS = [
  { id: 'distillation-tower', name: 'Distillation Tower', caption: 'Distillation', iconPath: iconPath('distillation-controller'), group: 'processing' },
  { id: 'basin-lid', name: 'Basin Fermenting', caption: 'Basin Lid', iconPath: iconPath('basin-lid'), group: 'processing' },
  { id: 'bulk-fermenter', name: 'Bulk Fermenter', iconPath: iconPath('bulk-fermenter'), group: 'processing' },
  { id: 'pumpjack', name: 'Pumpjack', iconPath: iconPath('pumpjack-crank'), group: 'farms' },
  { id: 'oil-barrel', name: 'Oil Barrels & Canisters', caption: 'Oil Storage', iconPath: iconPath('oil-barrel'), group: 'logistics' },
  { id: 'diesel-burner', name: 'Diesel Generators Burner', caption: 'Fuel Burner', iconPath: iconPath('diesel-burner'), group: 'generators' },
].map(tab => ({ ...tab, addon: 'createdieselgenerators' as const }));

export const BURNER_TABS = [
  { id: 'blaze-burner', name: 'Blaze Burner', iconPath: iconPath('blaze-burner') },
  { id: 'liquid-blaze-burner', name: 'Liquid Blaze Burner', caption: 'Liquid Burner',
    iconPath: iconPath('liquid-blaze-burner'), addon: 'createaddition' },
] satisfies OptionalAddonTab[];

const GENERATOR_ROUTES: Record<GeneratorId, { id: string; icon: string; caption?: string }> = {
  small: { id: 'water-wheel', icon: 'water-wheel' },
  large: { id: 'large-water-wheel', icon: 'large-water-wheel', caption: 'Large Wheel' },
  windmill: { id: 'windmill', icon: 'windmill-bearing', caption: 'Windmill' },
  steam: { id: 'steam-engine', icon: 'steam-engine' },
  crank: { id: 'hand-crank', icon: 'hand-crank' },
  valve: { id: 'valve-handle', icon: 'copper-valve-handle', caption: 'Valve Handle' },
  creative: { id: 'creative-motor', icon: 'creative-motor' },
  portable: { id: 'portable-engine', icon: 'portable-engine' },
  electric: { id: 'electric-motor', icon: 'electric-motor' },
  diesel: { id: 'diesel-engine', icon: 'diesel-engine' },
  'large-diesel': { id: 'large-diesel-engine', icon: 'large-diesel-engine' },
  'huge-diesel': { id: 'huge-diesel-engine', icon: 'huge-diesel-engine' },
};

export const GENERATOR_TABS = ALL_GENERATORS.map(generator => {
  const { id, icon, caption } = GENERATOR_ROUTES[generator.id];
  return {
    id,
    name: generator.label,
    caption,
    iconPath: iconPath(icon),
    wikiPage: GENERATOR_ADDONS[generator.id] ? undefined : 'https://mc-wiki.net/create/' + icon + '/',
    addon: GENERATOR_ADDONS[generator.id],
    generator,
  };
});

export const PLANNER_TAB: CalculatorData = {
  id: 'planner',
  name: 'Factory planner',
  caption: 'Planner',
  iconPath: iconPath('cogwheel'),
};

export const FARMS_TAB: CalculatorData = {
  id: 'farms',
  name: 'Farms & block generators',
  caption: 'Farms',
  iconPath: iconPath('wheat'),
};

export const PONDER_TAB: CalculatorData = {
  id: 'ponder',
  name: 'Ponder viewer',
  caption: 'Ponder',
  iconPath: iconPath('ponder'),
};

export const WORKSHOP_TABS: CalculatorData[] = [
  { id: 'spout', name: 'Spout', iconPath: iconPath('spout'), wikiPage: 'https://mc-wiki.net/create/spout/' },
  { id: 'sequence', name: 'Sequenced Assembly', caption: 'Assembly', iconPath: iconPath('precision-mechanism'),
    wikiPage: 'https://create.fandom.com/wiki/Sequenced_Assembly' },
  { id: 'packager', name: 'Packager', iconPath: iconPath('packager'), wikiPage: 'https://mc-wiki.net/create/packager/' },
  { id: 'logistics', name: 'Funnels, Chutes & Item Drain', caption: 'Item Transfer', iconPath: iconPath('brass-funnel') },
];

const LOGISTICS = new Set(['belt', 'arm', 'pump', 'packager', 'logistics']);
const machineTabs: CalculatorData[] = g_calculatorsData.map(tab => ({
  ...tab,
  caption: tab.name.replace(/^(Mechanical |Encased )/, ''),
}));

export const TAB_GROUPS: { id: string; label: string; tabs: OptionalAddonTab[] }[] = [
  { id: 'processing', label: 'Processing', tabs: [...machineTabs, ...WORKSHOP_TABS].filter(tab => !LOGISTICS.has(tab.id)) },
  { id: 'logistics', label: 'Logistics', tabs: [...machineTabs, ...WORKSHOP_TABS].filter(tab => LOGISTICS.has(tab.id)) },
  { id: 'generators', label: 'Power generators', tabs: [...GENERATOR_TABS, ...BURNER_TABS] },
  { id: 'farms', label: 'Resources', tabs: [FARMS_TAB] },
  { id: 'planning', label: 'Planning', tabs: [PLANNER_TAB] },
  { id: 'guides', label: 'Guides', tabs: [PONDER_TAB] },
].map(group => ({ ...group, tabs: [...group.tabs, ...DIESEL_TABS.filter(tab => tab.group === group.id)] }));

export const CALCULATOR_TABS = [...TAB_GROUPS.flatMap(group => group.tabs), ...ADDITION_TABS];

export function generatorRoute(id: GeneratorId): string {
  return GENERATOR_ROUTES[id].id;
}
