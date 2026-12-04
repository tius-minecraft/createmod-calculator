import { Component } from '@angular/core';
import { PonderFrameComponent, PONDER_VIEWER } from './ponder-frame.component';

@Component({
  standalone: true,
  imports: [PonderFrameComponent],
  template: `
    <main class="workbench">
      <div class="section-actions"><a class="tool-button" [href]="viewer">Open standalone viewer</a></div>
      <app-ponder-frame />
    </main>
  `,
  styles: ['.section-actions { justify-content: flex-end; }'],
})
export class PonderViewerComponent {
  readonly viewer = PONDER_VIEWER;
}
