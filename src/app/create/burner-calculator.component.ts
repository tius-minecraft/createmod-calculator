import { DecimalPipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { InputSideComponent } from '../calculator/shared/input-side/input-side.component';
import { OutputSideComponent } from '../calculator/shared/output-side/output-side.component';
import { Addons } from './addons';
import { FuelPickerComponent } from './fuel-picker.component';
import { blazeFuels, LEGACY_LIQUID_FUELS, liquidBurnerFuels } from './fuels';
import { OPERATIONS_PER_MINUTE } from './kinetics';
import { iconPath } from './tool-icons';

const HEAT_STATES = [
  { name: 'Passive heating', suffix: '-passive', heat: 'Passive only', fuel: 'No fuel', liquidFuel: 'No fuel' },
  { name: 'Heated', suffix: '', heat: '1 active level', fuel: 'Furnace fuel, such as coal', liquidFuel: 'Lava' },
  { name: 'Superheated', suffix: '-superheated', heat: '2 active levels', fuel: 'Blaze Cake', liquidFuel: 'Bioethanol' },
] as const;

@Component({
  standalone: true,
  imports: [DecimalPipe, FuelPickerComponent, InputSideComponent, OutputSideComponent, RouterLink],
  templateUrl: './burner-calculator.component.html',
})
export class BurnerCalculatorComponent {
  private readonly data = inject(ActivatedRoute).snapshot.data;
  private readonly addons = inject(Addons);
  readonly tool = this.data['tool'] as string;
  readonly liquid = this.data['addon'] === 'createaddition';
  readonly states = HEAT_STATES;
  readonly fuelOptions = computed(() => this.liquid
    ? liquidBurnerFuels(this.addons.active()) : blazeFuels(this.addons.active()));
  readonly legacyFuels = this.liquid ? LEGACY_LIQUID_FUELS : [];
  fuelItem = '';

  get fuel() {
    const options = this.fuelOptions();
    return options.find(fuel => fuel.item === this.fuelItem) ?? options[0];
  }
  get fuelRate() { return (this.liquid ? 1000 : 1) * OPERATIONS_PER_MINUTE / this.fuel.ticks; }
  get burnSeconds() { return this.fuel.ticks / (this.liquid ? 200 : 20); }

  stateIcon(suffix: string) {
    return iconPath(this.tool + suffix);
  }
}
