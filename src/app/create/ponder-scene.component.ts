import { Component, Input, OnChanges } from '@angular/core';
import { itemName, type Recipe } from './recipes';
import { resourceSourceId } from './resource-sources';
import { PonderFrameComponent, type PonderSelection } from './ponder-frame.component';

interface FarmPonder extends PonderSelection {
  scene: string;
  title: string;
  description: string;
}

const WHEAT: FarmPonder = {
  components: ['mechanical_harvester'],
  scene: 'harvester',
  title: 'Mechanical Harvester',
  description: 'This Create scene uses wheat to show harvest and replanting from a rotating contraption.',
};
const SAW: FarmPonder = {
  components: ['mechanical_saw'],
  scene: 'mechanical_saw/breaker',
  title: 'Sawing trees',
  description: 'The Mechanical Saw cuts the tree from the base.',
};
const DEPLOYER: FarmPonder = {
  components: ['deployer'],
  scene: 'deployer/contraption',
  title: 'Deployer placement',
  description: 'The Deployer places flowers from a contraption in this scene. Use the same action with saplings for this farm.',
};
const DRILL: FarmPonder = {
  components: ['mechanical_drill'],
  scene: 'mechanical_drill/breaker',
  title: 'Mechanical Drill',
  description: 'The Mechanical Drill breaks the block in front of it. This scene uses planks as the example.',
};
const CROPS = new Set(['potato', 'carrot', 'beetroot', 'nether_wart', 'sweet_berries']);

@Component({
  selector: 'app-ponder-scene',
  standalone: true,
  imports: [PonderFrameComponent],
  templateUrl: './ponder-scene.component.html',
  styleUrl: './ponder-scene.component.css',
})
export class PonderSceneComponent implements OnChanges {
  @Input({ required: true }) recipe!: Recipe;

  clips: FarmPonder[] = [];
  active = 0;

  ngOnChanges() {
    this.active = 0;
    this.clips = this.ponders().map(clip => ({ ...clip, only: true }));
  }

  private ponders(): FarmPonder[] {
    const id = resourceSourceId(this.recipe);
    const item = this.recipe.outputs[0].item;
    if (this.recipe.generator) return [{
      components: [item],
      scene: 'farm_capture:generator_' + id,
      title: itemName(item) + ' generator',
      description: 'Watch block formation and collection with a Mechanical Drill.',
    }];
    if (CROPS.has(id)) return [{
      components: [item],
      scene: 'farm_capture:harvest_' + id,
      title: 'Harvesting ' + itemName(item),
      description: 'The Mechanical Harvester passes over mature crops and leaves them ready to regrow.',
    }];
    const farm = this.recipe.farm;
    if (farm?.scene === 'tree') return [SAW, DEPLOYER];
    if (farm?.equipment[0] === 'create:mechanical_saw') return [SAW];
    if (farm?.equipment[0] === 'create:mechanical_drill') return [DRILL];
    return [WHEAT];
  }
}
