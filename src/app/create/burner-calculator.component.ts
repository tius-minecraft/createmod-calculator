import { DecimalPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EnumComponent } from '../calculator/shared/enum/enum.component';
import { InputSideComponent } from '../calculator/shared/input-side/input-side.component';
import { OutputSideComponent } from '../calculator/shared/output-side/output-side.component';
import { LIQUID_BURNER_FUELS, OPERATIONS_PER_MINUTE } from './kinetics';
import { itemName } from './recipes';
import { iconPath } from './tool-icons';

const HEAT_STATES = [
  { name: 'Passive heating', suffix: '-passive', heat: 'Passive only', fuel: 'No fuel', liquidFuel: 'No fuel' },
  { name: 'Heated', suffix: '', heat: '1 active level', fuel: 'Furnace fuel, such as coal', liquidFuel: 'Lava' },
  { name: 'Superheated', suffix: '-superheated', heat: '2 active levels', fuel: 'Blaze Cake', liquidFuel: 'Bioethanol' },
] as const;

@Component({
  standalone: true,
  imports: [DecimalPipe, EnumComponent, InputSideComponent, OutputSideComponent, RouterLink],
  templateUrl: './burner-calculator.component.html',
})
export class BurnerCalculatorComponent {
  private readonly data = inject(ActivatedRoute).snapshot.data;
  readonly liquid = this.data['addon'] === 'createaddition';
  readonly states = HEAT_STATES;
  readonly fuelOptions = LIQUID_BURNER_FUELS.map(fuel => itemName(fuel.item));
  fuelIndex = 0;

  get fuel() { return LIQUID_BURNER_FUELS[this.fuelIndex] ?? LIQUID_BURNER_FUELS[0]; }
  get fuelRate() { return 1000 * OPERATIONS_PER_MINUTE / this.fuel.ticks; }

  stateIcon(suffix: string) {
    return iconPath(this.data['tool'] + suffix);
  }
}
