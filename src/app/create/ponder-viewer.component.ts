import { Component, OnDestroy } from '@angular/core';

@Component({
  standalone: true,
  template: `
    <main class="workbench">
      <div class="section-actions"><a class="tool-button" href="assets/ponder-web/viewer-v5.html">Open standalone viewer</a></div>
      <iframe #viewer src="assets/ponder-web/viewer-v5.html" title="Interactive Create Ponder viewer"
        (load)="fit(viewer)"></iframe>
    </main>
  `,
  styles: [`
    .section-actions { justify-content: flex-end; }
    iframe { display: block; width: 100%; height: 740px; border: 0; color-scheme: dark; }
  `],
})
export class PonderViewerComponent implements OnDestroy {
  private observer?: ResizeObserver;

  fit(frame: HTMLIFrameElement) {
    this.observer?.disconnect();
    const body = frame.contentDocument?.querySelector('main');
    if (!body) return;
    const resize = () => {
      frame.style.height = Math.ceil(body.getBoundingClientRect().height) + 'px';
    };
    if (typeof ResizeObserver === 'undefined') return;
    resize();
    this.observer = new ResizeObserver(resize);
    this.observer.observe(body);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
  }
}
