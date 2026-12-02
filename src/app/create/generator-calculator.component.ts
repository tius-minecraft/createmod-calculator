import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { decimal } from '../calculator/constants';
import { InfoComponent } from '../calculator/shared/info/info.component';
import { InputSideComponent } from '../calculator/shared/input-side/input-side.component';
import { NumberComponent } from '../calculator/shared/number/number.component';
import { OutputSideComponent } from '../calculator/shared/output-side/output-side.component';
import { DEFAULT_MAX_RPM, electricMotorFe, portableEnginePower, steamPower, windmillPower, type Power } from './kinetics';
import { ALL_GENERATORS } from './calculator-tabs';
import { Addons } from './addons';
import { dieselEngineType, dieselPower } from './diesel';
import { FuelPickerComponent } from './fuel-picker.component';
import { dieselFuels, LEGACY_PORTABLE_FUELS, portableFuels } from './fuels';

@Component({
  standalone: true,
  imports: [FormsModule, FuelPickerComponent, InfoComponent, InputSideComponent, NumberComponent, OutputSideComponent],
  templateUrl: './generator-calculator.component.html',
})
export class GeneratorCalculatorComponent {
  readonly generator = inject(ActivatedRoute).snapshot.data['generator'] as typeof ALL_GENERATORS[number];
  private readonly addons = inject(Addons);
  readonly decimal = decimal;
  readonly maxRpm = DEFAULT_MAX_RPM;

  sails = 32;
  tanks = 16;
  heat = 4;
  water = 40;
  engines = 4;
  passive = false;
  motorRpm = DEFAULT_MAX_RPM;
  fuelItem = '';
  engineBlocks = 1;
  signal = 0;
  turbo = false;
  readonly legacyFuels = LEGACY_PORTABLE_FUELS;
  readonly engine = dieselEngineType(this.generator.id);
  readonly fuelOptions = computed(() => portableFuels(this.addons.active()));
  readonly dieselOptions = computed(() => dieselFuels(this.addons.active()));
  readonly motorDemand = electricMotorFe;

  get fuel() {
    const options = this.fuelOptions();
    return options.find(fuel => fuel.item === this.fuelItem) ?? options[0];
  }

  get dieselResult() {
    if (!this.engine) return undefined;
    const options = this.dieselOptions();
    const fuel = options.find(option => option.item === this.fuelItem) ?? options[0];
    return fuel && dieselPower(fuel, this.engine, this.engineBlocks, this.signal, this.turbo);
  }

  get power(): Power {
    switch (this.generator.id) {
      case 'windmill': return windmillPower(this.sails);
      case 'steam': return steamPower(this.tanks, this.heat, this.water, this.engines, this.passive);
      case 'portable': return portableEnginePower(this.fuel);
      case 'electric':
      case 'creative': return { rpm: this.motorRpm, su: this.motorRpm * this.generator.su / this.generator.rpm };
      default: return this.dieselResult ?? this.generator;
    }
  }
}
