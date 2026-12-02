import { Component, Input } from '@angular/core';

export interface ItemAtlas {
  columns: number;
  rows: number;
  items: Record<string, number>;
}

let atlasRequest: Promise<ItemAtlas> | undefined;

export function loadItemAtlas(): Promise<ItemAtlas> {
  atlasRequest ??= fetch(new URL('assets/data/item-icons.json', document.baseURI))
    .then(response => {
      if (!response.ok) throw new Error('Could not load item icons.');
      return response.json() as Promise<ItemAtlas>;
    })
    .catch(error => {
      atlasRequest = undefined;
      throw error;
    });
  return atlasRequest;
}

@Component({
  selector: 'app-item-icon',
  standalone: true,
  template: '@if (atlas && index !== undefined) {<span [style.background-image]="image" [style.background-size]="size" [style.background-position]="position"></span>}',
  host: { 'aria-hidden': 'true', '[style.--item-pixels]': 'pixels + "px"' },
  styles: [`
    :host { display: inline-flex; flex: 0 0 var(--item-pixels); width: var(--item-pixels); height: var(--item-pixels); }
    span { width: 100%; height: 100%; image-rendering: pixelated; background-repeat: no-repeat; }
    :host:empty { display: none; }
  `],
})
export class ItemIconComponent {
  @Input({ required: true }) item!: string;
  @Input() atlas?: ItemAtlas;
  @Input() pixels = 20;

  readonly image = 'url("assets/data/item-icons.png")';

  get index() {
    const type = this.item.endsWith(';splash]') ? 'minecraft:splash_potion'
      : this.item.endsWith(';lingering]') ? 'minecraft:lingering_potion' : undefined;
    return this.atlas?.items[this.item] ?? this.atlas?.items[type ?? this.item.split('[')[0]];
  }

  get size() {
    return this.atlas ? this.atlas.columns * this.pixels + 'px ' + this.atlas.rows * this.pixels + 'px' : '';
  }

  get position() {
    const index = this.index;
    if (!this.atlas || index === undefined) return '';
    const column = index % this.atlas.columns;
    const row = Math.floor(index / this.atlas.columns);
    return -column * this.pixels + 'px ' + -row * this.pixels + 'px';
  }
}
