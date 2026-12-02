import { Injectable, signal } from '@angular/core';

export const ADDONS = [
  { id: 'aeronautics', name: 'Create Aeronautics', catalog: 'aeronautics-1.3.3',
    url: 'https://modrinth.com/mod/create-aeronautics/version/demX2roU' },
  { id: 'createaddition', name: 'Create Crafts & Additions', catalog: 'createaddition-1.7.2',
    url: 'https://modrinth.com/mod/createaddition/version/hsjVajlP' },
  { id: 'createdieselgenerators', name: 'Create Diesel Generators', catalog: 'createdieselgenerators-1.3.16',
    url: 'https://modrinth.com/mod/create-diesel-generators/version/yzsE99E2' },
] as const;

export type AddonId = typeof ADDONS[number]['id'];
const namespaces: Record<string, AddonId> = {
  aeronautics: 'aeronautics', simulated: 'aeronautics', offroad: 'aeronautics', createaddition: 'createaddition',
  createdieselgenerators: 'createdieselgenerators',
};

export function materialAddon(material: string): AddonId | undefined {
  return namespaces[material.replace(/^fluid:/, '').split(':')[0]];
}

@Injectable({ providedIn: 'root' })
export class Addons {
  private readonly enabled = signal(ADDONS.filter(addon => this.load(addon.id)).map(addon => addon.id));
  readonly active = this.enabled.asReadonly();

  has(id: AddonId): boolean {
    return this.active().includes(id);
  }

  set(id: AddonId, enabled: boolean) {
    this.enabled.update(ids => ADDONS.map(addon => addon.id).filter(key => key === id ? enabled : ids.includes(key)));
    try {
      localStorage.setItem('create-calculator.addon.' + id, enabled ? '1' : '0');
    } catch {
      // The selection remains active in memory.
    }
  }

  private load(id: AddonId): boolean {
    try {
      return localStorage.getItem('create-calculator.addon.' + id) === '1';
    } catch {
      return false;
    }
  }
}
