import { Addons, materialAddon, type AddonId } from '../create/addons';
import { Component, effect, inject, OnInit } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DEFAULT_MAX_RPM, OPERATIONS_PER_MINUTE, portableEnginePower } from '../create/kinetics';
import { dieselEngineType, dieselPower } from '../create/diesel';
import { FuelPickerComponent } from '../create/fuel-picker.component';
import { dieselFuels, portableFuels } from '../create/fuels';
import { itemName, loadCatalog, MACHINES, materialUnit, type Recipe, RecipeCatalog, recipeName } from '../create/recipes';
import { MACHINE_ICONS, iconPath } from '../create/tool-icons';
import { ALL_GENERATORS, GENERATOR_ADDONS, generatorRoute, type GeneratorId } from '../create/calculator-tabs';
import { automaticRecipe, buildPlan, Plan, PlanStage, PlannerSettings, Goal } from './production-plan';
import { readPlannerSettings, savePlannerSettings } from './planner-settings';
import { PlanGraphComponent } from './plan-graph.component';
import { PonderDisclosureComponent } from '../create/ponder-disclosure.component';
import { stagePonder } from '../create/ponder-tabs';
import { DEFAULT_BOTTOMLESS_THRESHOLD, generatorCollection, resourceSourceId } from '../create/resource-sources';
import { ItemIconComponent, loadItemAtlas, type ItemAtlas } from './item-icon.component';

interface PlanExample extends Goal {
  title?: string;
  addon?: AddonId;
  recipes?: Record<string, string>;
}

const EXAMPLES: PlanExample[] = [
  { item: 'create:precision_mechanism', rate: 60 },
  { item: 'create:brass_ingot', rate: 120 },
  { item: 'create:sturdy_sheet', rate: 60 },
  { item: 'create:track', rate: 120 },
  { item: 'minecraft:iron_ingot', rate: 16, title: 'Iron from gravel', recipes: {
    'minecraft:iron_ingot': 'create:compacting/minecraft/iron_ingot_from_nuggets',
    'minecraft:iron_nugget': 'create:splashing/gravel',
    'minecraft:gravel': 'create:crushing/fallback/cobblestone',
  }},
  { item: 'minecraft:potion[minecraft:strength]', rate: 60, title: 'Potion of Strength' },
  { item: 'minecraft:netherrack', rate: 60, title: 'Netherrack (CC&A)', addon: 'createaddition', recipes: {
    'minecraft:netherrack': 'createaddition:mixing/netherrack',
    'create:cinder_flour': '',
  }},
  { item: 'minecraft:wheat', rate: 2, title: 'Wheat farm', recipes: { 'minecraft:wheat': 'planner:farm/wheat' } },
  { item: 'minecraft:oak_log', rate: 8, title: 'Oak farm', recipes: { 'minecraft:oak_log': 'planner:farm/oak_tree' } },
  { item: 'fluid:createdieselgenerators:diesel', rate: 1000, title: 'Diesel from crude oil', addon: 'createdieselgenerators' },
  { item: 'fluid:createdieselgenerators:biodiesel', rate: 1000, title: 'Biodiesel', addon: 'createdieselgenerators' },
];

@Component({
  standalone: true,
  imports: [FormsModule, DecimalPipe, PercentPipe, RouterLink, FuelPickerComponent, ItemIconComponent, PlanGraphComponent, PonderDisclosureComponent],
  templateUrl: './planner.component.html',
})
export class PlannerComponent implements OnInit {
  readonly itemName = itemName;
  readonly recipeName = recipeName;
  readonly unit = materialUnit;
  readonly Infinity = Number.POSITIVE_INFINITY;
  readonly machines = MACHINES;
  readonly stagePonder = stagePonder;
  readonly machineIcons = MACHINE_ICONS;
  readonly iconPath = iconPath;
  private readonly addons = inject(Addons);
  private loadVersion = 0;

  get examples() { return EXAMPLES.filter(example => !example.addon || this.addons.has(example.addon)); }
  get generatorTypes() {
    return ALL_GENERATORS.filter(source => {
      const addon = GENERATOR_ADDONS[source.id];
      return !addon || this.addons.has(addon);
    });
  }
  get goals() {
    return this.settings.goals.filter(goal => {
      const addon = materialAddon(goal.item);
      return !addon || this.addons.has(addon);
    });
  }
  get pausedTargets() { return this.settings.goals.length - this.goals.length; }
  readonly bottomlessThreshold = DEFAULT_BOTTOMLESS_THRESHOLD;
  readonly generatorCollection = generatorCollection;
  readonly sourceId = resourceSourceId;
  settings = readPlannerSettings();
  catalog?: RecipeCatalog;
  atlas?: ItemAtlas;
  plan?: Plan;
  error = '';
  search = '';
  finding = false;
  selectedStage = '';
  showSettings = false;
  showProducts = false;
  generator: GeneratorId = 'large';
  generatorFuel = '';
  readonly generatorRoute = generatorRoute;

  constructor() {
    effect(() => void this.load(this.addons.active()));
  }

  ngOnInit() {
    void loadItemAtlas().then(atlas => this.atlas = atlas).catch(() => undefined);
  }

  async load(active = this.addons.active()) {
    const version = ++this.loadVersion;
    this.error = '';
    this.catalog = undefined;
    if (!this.generatorTypes.some(source => source.id === this.generator)) this.generator = 'large';
    try {
      const catalog = await loadCatalog(active);
      if (version !== this.loadVersion) return;
      this.catalog = catalog;
      this.update();
    } catch {
      if (version === this.loadVersion) this.error = 'Could not load the recipe catalog.';
    }
  }

  get searchResults() {
    const query = this.search.trim().toLowerCase();
    if (!query) return [];
    return this.catalog?.items.filter(item => itemName(item).toLowerCase().includes(query) || item.includes(query))
      .sort((a, b) => Number(itemName(b).toLowerCase().startsWith(query)) - Number(itemName(a).toLowerCase().startsWith(query)))
      .slice(0, 12) ?? [];
  }

  get visibleStage() {
    return this.plan?.stages.find(stage => stage.item === this.selectedStage);
  }

  get lanes() {
    const lanes = new Map<number, PlanStage[]>();
    for (const stage of this.plan?.stages ?? []) {
      if (!lanes.has(stage.depth)) lanes.set(stage.depth, []);
      lanes.get(stage.depth)!.push(stage);
    }
    return [...lanes];
  }

  get equipmentSummary() {
    const totals = new Map<string, number>();
    for (const stage of this.plan?.stages ?? []) {
      for (const machine of stage.equipment) {
        const label = machine.machine === 'crushing' ? 'Crushing Wheel'
          : machine.machine === 'compacting' ? this.machines.press.label : this.machines[machine.machine].label;
        const blocks = machine.blocks * (machine.machine === 'crushing' ? 2 : 1);
        if (blocks) totals.set(label, (totals.get(label) ?? 0) + blocks);
      }
      if (stage.support) totals.set('Blaze Burner', (totals.get('Blaze Burner') ?? 0) + stage.support);
      if (stage.basins) totals.set('Basin', (totals.get('Basin') ?? 0) + stage.basins);
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b));
  }

  shiftFlow(flow: HTMLElement, direction: number) {
    flow.scrollBy({ left: direction * Math.max(190, flow.clientWidth * .8), behavior: 'auto' });
  }

  get generatorCount() {
    const source = this.generatorTypes.find(source => source.id === this.generator);
    const capacity = this.generatorFuelStats?.su ?? source?.su ?? 1;
    return Math.ceil((this.plan?.stress ?? 0) / capacity);
  }

  get generatorFuelOptions() {
    if (dieselEngineType(this.generator)) return dieselFuels(this.addons.active());
    return this.generator === 'portable' ? portableFuels(this.addons.active()) : [];
  }

  get generatorFuelStats() {
    const active = this.addons.active();
    const engine = dieselEngineType(this.generator);
    if (engine) {
      const options = dieselFuels(active);
      const fuel = options.find(option => option.item === this.generatorFuel) ?? options[0];
      return fuel && { item: fuel.item, ...dieselPower(fuel, engine, 1, 0, false) };
    }
    if (this.generator === 'portable') {
      const options = portableFuels(active);
      const fuel = options.find(option => option.item === this.generatorFuel) ?? options[0];
      return { item: fuel.item, ...portableEnginePower(fuel), fuelRate: OPERATIONS_PER_MINUTE / fuel.ticks };
    }
    return undefined;
  }

  view(item: string, scroll = false) {
    this.selectedStage = this.selectedStage === item && !scroll ? '' : item;
    if (this.selectedStage) requestAnimationFrame(() => document.getElementById('stage-details')?.scrollIntoView({ block: 'nearest' }));
  }

  addGoal(item: string, rate = 60) {
    const current = this.settings.goals.find(goal => goal.item === item);
    if (!current) this.settings.goals.push({ item, rate });
    this.search = '';
    this.finding = false;
    this.update();
  }

  setView(view: 'flow' | 'graph') {
    this.settings.view = view;
    savePlannerSettings(this.settings);
  }

  useExample(example: PlanExample) {
    this.settings.goals = [{ item: example.item, rate: example.rate }];
    Object.assign(this.settings.recipes, example.recipes);
    this.selectedStage = '';
    this.update();
  }

  removeGoal(item: string) {
    this.settings.goals = this.settings.goals.filter(goal => goal.item !== item);
    this.update();
  }

  setRate(goal: Goal, rate: number | null) {
    goal.rate = this.bounded(rate, 0, 1_000_000);
    this.update();
  }

  setMachineSetting(key: 'rpm' | 'beltRpm' | 'batch', value: number | null) {
    this.settings[key] = Math.trunc(this.bounded(value, key === 'batch' ? 1 : 0, key === 'batch' ? 64 : DEFAULT_MAX_RPM));
    this.update();
  }

  setRecipe(item: string, value: string) {
    if (value === 'auto') delete this.settings.recipes[item];
    else this.settings.recipes[item] = value;
    this.update();
  }

  setIngredient(key: string, value: string) {
    this.settings.ingredients[key] = value;
    this.update();
  }

  setLimit(key: string, value: number | null) {
    if (value === null) delete this.settings.limits[key];
    else this.settings.limits[key] = Math.trunc(this.bounded(value, 0, 1_000_000));
    this.update();
  }

  get recipeChoice() {
    const saved = this.settings.recipes[this.selectedStage];
    return saved === '' || this.catalog?.producers(this.selectedStage).some(recipe => recipe.id === saved)
      ? saved : 'auto';
  }

  get defaultRecipeLabel() {
    const recipe = this.catalog && automaticRecipe(this.selectedStage, this.catalog, this.settings);
    return recipe ? recipeName(recipe) : 'External supply';
  }

  hasRecipes(item: string) {
    return (this.catalog?.producers(item).length ?? 0) > 0;
  }

  get recipeGroups() {
    const groups = new Map<string, Recipe[]>();
    for (const recipe of this.catalog?.producers(this.selectedStage) ?? []) {
      const group = MACHINES[recipe.machine].label;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(recipe);
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b));
  }

  exportCsv() {
    if (!this.plan) return;
    const rows = [['Type', 'Material', 'Unit', 'Per minute', 'Recipe or machine', 'Machine units', 'Stress (SU)']];
    for (const section of this.plan.stages) {
      const material = section.item;
      rows.push([section.recipe.bottomless ? 'Bottomless supply' : 'Production',
        material, this.unit(material), String(section.rate), section.recipe.id, '', '']);
      for (const input of section.input) {
        rows.push(['Ingredient', input.item, this.unit(input.item), String(input.rate), section.recipe.id, '', '']);
      }
      if (section.farm) {
        rows.push(['Farm plots', material, this.unit(material), String(section.farm.installed * section.farm.ratePerPlot),
          section.recipe.farm!.method, String(section.farm.installed), '']);
      }
      if (section.basins) rows.push(['Equipment', material, '', '', 'Basin', String(section.basins), '']);
      for (const machine of section.equipment) {
        rows.push(['Equipment', material, '', '', this.machines[machine.machine].label,
          String(machine.installed), String(machine.stress)]);
      }
    }
    for (const material of this.plan.external) {
      rows.push(['External input', material.item, this.unit(material.item), String(material.rate), '', '', '']);
    }
    for (const material of this.plan.byproducts) {
      rows.push(['Byproduct', material.item, this.unit(material.item), String(material.rate), '', '', '']);
    }
    const csv = rows.map(row => row.map(cell => '"' + cell.replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'create-factory-plan.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private update() {
    if (this.catalog) {
      this.plan = buildPlan(this.catalog, { ...this.settings, goals: this.goals });
      if (this.selectedStage && !this.visibleStage && !this.plan.external.some(input => input.item === this.selectedStage)) {
        this.selectedStage = '';
      }
    }
    savePlannerSettings(this.settings);
  }

  private bounded(value: number | null, min: number, max: number) {
    return Math.max(min, Math.min(max, typeof value === 'number' && Number.isFinite(value) ? value : min));
  }
}
