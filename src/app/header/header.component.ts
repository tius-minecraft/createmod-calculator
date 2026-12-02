import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { ADDITION_TABS, GENERATOR_TABS, TAB_GROUPS } from '../create/calculator-tabs';
import { ADDONS, Addons, type AddonId } from '../create/addons';
import { TooltipDirective } from '../tooltip';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, TooltipDirective],
  templateUrl: './header.component.html',
  styleUrl: './header.component.css',
})
export class HeaderComponent {
  readonly addons = ADDONS;
  readonly selection = inject(Addons);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly groups = computed(() => TAB_GROUPS.map(group => {
    const tabs = group.tabs.filter(tab => {
      const addon = GENERATOR_TABS.find(generator => generator.id === tab.id)?.addon;
      return !addon || this.selection.has(addon);
    });
    return { ...group, tabs: [...tabs, ...ADDITION_TABS.filter(tab => tab.group === group.id && this.selection.has('createaddition'))] };
  }));

  toggleAddon(id: AddonId, enabled: boolean) {
    this.selection.set(id, enabled);
    if (!enabled && this.route.firstChild?.snapshot.data['addon'] === id) {
      void this.router.navigate(['/planner']);
    }
  }

  revealActive(list: HTMLElement, tab: HTMLElement) {
    const viewport = list.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    if (item.left < viewport.left) {
      list.scrollLeft += item.left - viewport.left;
    } else if (item.right > viewport.right) {
      list.scrollLeft += item.right - viewport.right;
    }
  }
}
