import { DecimalPipe } from '@angular/common';
import { Component, inject, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { EnumComponent } from '../calculator/shared/enum/enum.component';
import { InputSideComponent } from '../calculator/shared/input-side/input-side.component';
import { NumberComponent } from '../calculator/shared/number/number.component';
import { OutputSideComponent } from '../calculator/shared/output-side/output-side.component';
import { ADDONS, Addons } from './addons';
import { alternatorFe, chargeTicks, ELECTRIC_MOTOR, LIQUID_BURNER_FUELS, OPERATIONS_PER_MINUTE, rollingTicks } from './kinetics';
import { expectedYield, itemName, loadCatalog, type Recipe } from './recipes';

@Component({
  standalone: true,
  imports: [DecimalPipe, EnumComponent, InputSideComponent, NumberComponent, OutputSideComponent],
  templateUrl: './addition-calculator.component.html',
})
export class AdditionCalculatorComponent implements OnInit {
  readonly tool = inject(ActivatedRoute).snapshot.data['tool'] as string;
  private readonly addons = inject(Addons);
  readonly source = ADDONS[1].url;
  readonly itemName = itemName;
  readonly burnerOptions = LIQUID_BURNER_FUELS.map(fuel => itemName(fuel.item));
  readonly alternatorFe = alternatorFe;

  rpm = 256;
  availableFe = 2000;
  blocks = 1;
  load = 1000;
  fuelIndex = 0;
  recipeIndex = 0;
  recipes: Recipe[] = [];
  labels: string[] = [];
  error = false;

  async ngOnInit() {
    if (this.tool !== 'rolling-mill' && this.tool !== 'tesla-coil') return;
    try {
      const result = await loadCatalog(this.addons.active());
      this.recipes = result.recipes.filter(recipe => recipe.machine === (this.tool === 'rolling-mill' ? 'rolling' : 'charging'));
      this.labels = this.recipes.map(recipe =>
        itemName(recipe.outputs[0].item) + ' ← ' + itemName(recipe.inputs[0].choices[0]));
    } catch {
      this.error = true;
    }
  }

  get recipe() { return this.recipes[this.recipeIndex] ?? this.recipes[0]; }

  get throughput() {
    const recipe = this.recipe;
    if (!recipe) return undefined;
    const ticks = recipe.machine === 'rolling' ? rollingTicks(this.rpm)
      : chargeTicks(recipe.energy ?? 0, Math.min(this.availableFe, recipe.chargeRate ?? 2000));
    return { ticks, output: OPERATIONS_PER_MINUTE / ticks * expectedYield(recipe, recipe.outputs[0].item) };
  }

  get fuel() { return LIQUID_BURNER_FUELS[this.fuelIndex] ?? LIQUID_BURNER_FUELS[0]; }
  get fuelRate() { return 1000 * OPERATIONS_PER_MINUTE / this.fuel.ticks; }
  get alternatorStress() { return ELECTRIC_MOTOR.su * this.rpm / ELECTRIC_MOTOR.rpm; }
  get pumpDemand() { return this.rpm ? Math.max(1, Math.round(120 * this.rpm / 256)) : 0; }
  get capacity() { return 2_000_000 * this.blocks; }
  get dischargeMinutes() { return this.capacity / Math.min(5000, this.load) / OPERATIONS_PER_MINUTE; }
}
