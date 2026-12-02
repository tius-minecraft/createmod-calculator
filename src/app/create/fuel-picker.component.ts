import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CalculatorService } from '../calculator/calculator.service';
import { ItemIconComponent, loadItemAtlas, type ItemAtlas } from '../planner/item-icon.component';
import type { FuelOption } from './fuels';
import { itemName } from './recipes';

let nextPicker = 0;

@Component({
  selector: 'app-fuel-picker',
  standalone: true,
  imports: [ItemIconComponent],
  template: `
    <fieldset>
      <legend>Fuel</legend>
      <div class="fuels">
        @for (option of options; track option.item) {
          <label>
            <input type="radio" [name]="name" [value]="option.item"
              [checked]="selected === option.item" (change)="choose(option.item)">
            <app-item-icon [item]="option.item" [atlas]="atlas" [pixels]="28" />
            <span>{{ option.label ?? itemName(option.item) }}</span>
          </label>
        }
      </div>
    </fieldset>
  `,
  styles: [`
    :host { display: block; width: 100%; }
    fieldset { margin: 0; padding: 9px; border: 1px solid var(--slot-divider); min-width: 0; }
    legend { padding: 0 5px; font-size: 12px; text-transform: uppercase; }
    .fuels { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
    label { position: relative; display: flex; align-items: center; gap: 6px; cursor: pointer;
      border: 2px solid; border-image: var(--secondaryGradient) 1; background: var(--slot-fill);
      padding: 4px 8px; min-height: 36px; box-sizing: border-box; font-size: 12px; }
    label:has(input:checked) { border-image: var(--primaryHoverGradient) 1; background: #222021; }
    label:has(input:focus-visible) { outline: 2px solid #9c9ab5; outline-offset: 1px; }
    input { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
  `],
})
export class FuelPickerComponent {
  @Input({ required: true }) options!: readonly FuelOption[];
  @Input() value = '';
  @Input() storageKey = '';
  @Input() legacyItems: readonly string[] = [];
  @Output() readonly valueChange = new EventEmitter<string>();

  private readonly calculator = inject(CalculatorService);
  readonly name = 'fuel-' + ++nextPicker;
  readonly itemName = itemName;
  atlas?: ItemAtlas;

  get selected() {
    return this.options.some(fuel => fuel.item === this.value) ? this.value : this.options[0]?.item;
  }

  ngOnInit() {
    void loadItemAtlas().then(atlas => this.atlas = atlas).catch(() => undefined);
    if (!this.storageKey) return;
    try {
      const saved = localStorage.getItem('create-calculator.fuel.' + this.storageKey);
      const index = this.legacyItems.length ? this.calculator.getSavedProperty('fuel') : null;
      const item = saved ?? (index === null ? undefined : this.legacyItems[index]);
      if (item && this.options.some(option => option.item === item)) {
        queueMicrotask(() => this.valueChange.emit(item));
      }
    } catch {
      // The current selection still works with storage disabled.
    }
  }

  choose(item: string) {
    this.valueChange.emit(item);
    if (!this.storageKey) return;
    try {
      localStorage.setItem('create-calculator.fuel.' + this.storageKey, item);
    } catch {
      // The current selection remains active in memory.
    }
  }
}
