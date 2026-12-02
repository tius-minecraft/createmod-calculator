import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EnumComponent } from '../calculator/shared/enum/enum.component';
import { InputSideComponent } from '../calculator/shared/input-side/input-side.component';
import { NumberComponent } from '../calculator/shared/number/number.component';
import { OutputSideComponent } from '../calculator/shared/output-side/output-side.component';
import { ItemIconComponent, loadItemAtlas, type ItemAtlas } from '../planner/item-icon.component';
import { Addons } from './addons';
import { bulkFermentingTicks, dieselBurner, pumpjackTicks, pumpjackYield } from './diesel';
import { FuelPickerComponent } from './fuel-picker.component';
import { dieselFuels } from './fuels';
import { OPERATIONS_PER_MINUTE } from './kinetics';
import { expectedYield, itemName, loadCatalog, materialUnit, recipeName, type Recipe, type TimedMachine } from './recipes';

const RECIPE_TOOLS: Record<string, TimedMachine> = {
  'distillation-tower': 'distillation',
  'basin-lid': 'basin_fermenting',
  'bulk-fermenter': 'bulk_fermenting',
};

@Component({
  standalone: true,
  imports: [DecimalPipe, FormsModule, RouterLink, EnumComponent, FuelPickerComponent, InputSideComponent,
    ItemIconComponent, NumberComponent, OutputSideComponent],
  templateUrl: './diesel-calculator.component.html',
})
export class DieselCalculatorComponent implements OnInit {
  readonly tool = inject(ActivatedRoute).snapshot.data['tool'] as string;
  private readonly addons = inject(Addons);
  readonly machine = RECIPE_TOOLS[this.tool];
  readonly bulk = this.machine === 'bulk_fermenting';
  readonly distilling = this.machine === 'distillation';
  readonly fuels = computed(() => dieselFuels(this.addons.active()));
  readonly itemName = itemName;
  readonly unit = materialUnit;
  readonly source = 'https://github.com/george8188625/Create-Diesel-Generators/tree/150ff6ea6b809e6c7ce7138df5c7be9fbf807c15';
  readonly canisterIcon = 'assets/icons/canister.png';

  recipes: Recipe[] = [];
  labels: string[] = [];
  recipeIndex = 0;
  atlas?: ItemAtlas;
  error = false;
  fuelItem = '';
  valve = 100;
  signal = 0;
  rpm = 64;
  head = 4;
  linkage = 4;
  largeCrank = false;
  reserve = 4000;
  infinite = false;
  width = 1;
  height = 1;
  heaters = 1;
  barrelWidth = 1;
  barrelLength = 1;
  canisterCapacityLevel = 0;

  async ngOnInit() {
    if (!this.machine) return;
    void loadItemAtlas().then(atlas => this.atlas = atlas).catch(() => undefined);
    try {
      const catalog = await loadCatalog(this.addons.active());
      this.recipes = catalog.recipes.filter(recipe => recipe.machine === this.machine);
      this.labels = this.recipes.map(recipe => this.distilling
        ? recipe.heat === 'superheated' ? 'Superheated' : 'Heated'
        : itemName(recipe.outputs[0].item) + ' · ' + recipeName(recipe).split(' · ')[1]);
    } catch {
      this.error = true;
    }
  }

  get burner() {
    const fuel = this.fuels().find(entry => entry.item === this.fuelItem) ?? this.fuels()[0];
    return fuel && dieselBurner(fuel, this.valve, this.signal);
  }

  get oil() {
    const cycle = pumpjackTicks(this.rpm);
    const yieldPerTurn = Math.min(8000, pumpjackYield(this.head, this.linkage, this.largeCrank));
    const rate = this.reserve > 0 || this.infinite ? OPERATIONS_PER_MINUTE / cycle * yieldPerTurn : 0;
    return { cycle, yieldPerTurn, rate, duration: this.reserve * 1000 / rate, stress: this.rpm * 16 };
  }

  get recipe() { return this.recipes[this.recipeIndex] ?? this.recipes[0]; }

  get operations() {
    const ticks = this.recipe?.ticks ?? 0;
    const width = Math.trunc(this.width);
    const cycle = this.bulk ? bulkFermentingTicks(ticks, width, Math.trunc(this.height)) : ticks;
    const area = width ** 2;
    const batches = this.distilling ? Math.min(Math.trunc(this.heaters), area) : this.bulk ? area : 1;
    return { cycle, batches, rate: cycle ? OPERATIONS_PER_MINUTE / cycle * batches : 0 };
  }

  get products() {
    const recipe = this.recipe;
    return !recipe ? [] : [...new Set(recipe.outputs.map(output => output.item))]
      .map(item => ({ item, rate: expectedYield(recipe, item) * this.operations.rate }));
  }

  get barrelBlocks() {
    const width = Math.trunc(this.barrelWidth);
    return width ** 2 * Math.min(Math.trunc(this.barrelLength), width * 4);
  }

  get canisterCapacity() { return 4 + Math.trunc(this.canisterCapacityLevel); }
}
