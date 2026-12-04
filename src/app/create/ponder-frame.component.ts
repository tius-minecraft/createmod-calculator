import { Component, computed, inject, input, OnDestroy } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { Addons } from './addons';

export const PONDER_VIEWER = 'assets/ponder-web/viewer-v8.html';

export interface PonderSelection {
  components: readonly string[];
  scene?: string;
  only?: boolean;
}

@Component({
  selector: 'app-ponder-frame',
  standalone: true,
  template: `
    <iframe #viewer [src]="url()" [title]="title()" loading="lazy" (load)="fit(viewer)"></iframe>
  `,
  styles: [`
    :host { display: block; width: 100%; min-width: 0; }
    iframe { display: block; width: 100%; height: 540px; border: 0; color-scheme: dark; }
  `],
})
export class PonderFrameComponent implements OnDestroy {
  readonly title = input('Interactive Create Ponder viewer');
  readonly selection = input<PonderSelection>();
  private readonly addons = inject(Addons);
  private readonly sanitizer = inject(DomSanitizer);
  private observer?: ResizeObserver;

  readonly url = computed(() => {
    const params = new URLSearchParams({ addons: this.addons.active().join(',') });
    const selection = this.selection();
    if (selection) {
      params.set('embed', '1');
      params.set('components', selection.components.join(','));
      if (selection.scene) params.set('scene', selection.scene);
      if (selection.only) params.set('only', '1');
    }
    return this.sanitizer.bypassSecurityTrustResourceUrl(PONDER_VIEWER + '?' + params);
  });

  fit(frame: HTMLIFrameElement) {
    this.observer?.disconnect();
    const body = frame.contentDocument?.querySelector('main');
    if (!body || typeof ResizeObserver === 'undefined') return;
    const resize = () => {
      frame.style.height = Math.ceil(body.getBoundingClientRect().height) + 'px';
    };
    resize();
    this.observer = new ResizeObserver(resize);
    this.observer.observe(body);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
  }
}
