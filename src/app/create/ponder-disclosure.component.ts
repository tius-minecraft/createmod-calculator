import { Component, input, signal } from '@angular/core';
import { PonderFrameComponent, type PonderSelection } from './ponder-frame.component';
import { PonderSceneComponent } from './ponder-scene.component';
import type { Recipe } from './recipes';

@Component({
  selector: 'app-ponder-disclosure',
  standalone: true,
  imports: [PonderFrameComponent, PonderSceneComponent],
  template: `
    <details #guide (toggle)="guide.open && opened.set(true)">
      <summary>Ponder</summary>
      @if (opened()) {
        @if (recipe(); as farm) {
          <app-ponder-scene [recipe]="farm" />
        } @else {
          <app-ponder-frame [selection]="selection()" [title]="title() + ' Ponder'" />
        }
      }
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    summary { width: fit-content; cursor: pointer; color: var(--primaryTextColor); }
    app-ponder-frame, app-ponder-scene { margin-top: 8px; }
  `],
})
export class PonderDisclosureComponent {
  readonly selection = input<PonderSelection>();
  readonly recipe = input<Recipe>();
  readonly title = input('');
  protected readonly opened = signal(false);
}
