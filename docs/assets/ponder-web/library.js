import { loadCaptureCatalog } from './capture-player.js?v=8';

const addons = {
  aeronautics: { name: 'Create Aeronautics', namespaces: ['aeronautics', 'simulated', 'offroad', 'sable'] },
  createaddition: { name: 'Create Crafts & Additions', namespaces: ['createaddition'] },
  createdieselgenerators: { name: 'Create Diesel Generators', namespaces: ['createdieselgenerators'] },
};
const localId = id => id.replace(/^create:/, '');

function activeAddons(params) {
  if (params.has('addons')) {
    return params.get('addons').split(',').filter(id => Object.hasOwn(addons, id));
  }
  try {
    return Object.keys(addons).filter(id => localStorage.getItem('create-calculator.addon.' + id) === '1');
  } catch {
    return [];
  }
}

export async function loadLibrary() {
  const params = new URLSearchParams(location.search);
  const focus = (params.get('components') ?? '').split(',').filter(Boolean).map(localId);
  const selected = params.get('scene');
  const enabled = activeAddons(params);
  const loadExtras = enabled.length || focus.some(id => id.includes(':')) || selected?.includes(':');
  const [base, capture, extra] = await Promise.all([
    fetch('./catalog.json?v=7').then(response => {
      if (!response.ok) throw new Error('Ponder catalog could not be loaded.');
      return response.json();
    }),
    loadCaptureCatalog(),
    loadExtras && loadCaptureCatalog('extras'),
  ]);
  if (!capture || (loadExtras && !extra)) throw new Error('The Ponder recordings are unavailable.');

  const sources = new Map([...capture.scenes.keys()].map(id => [id, capture]));
  const components = new Map(base.components.map(item => [item.id, item]));
  const categories = new Map(base.categories.map(tag => [tag.id, tag]));
  const scenes = [...base.scenes];

  if (extra) {
    const extraLibrary = extra.library;
    const namespace = new Set(enabled.flatMap(id => addons[id].namespaces));
    const explicitlyRequested = new Set(extraLibrary.components
      .filter(item => !item.id.startsWith('create:') && focus.includes(item.id)).flatMap(item => item.scenes));
    const available = extraLibrary.scenes.filter(scene =>
      namespace.has(scene.namespace) || scene.id === selected || explicitlyRequested.has(scene.id));
    const ids = new Set(available.map(scene => scene.id));
    for (const scene of available) {
      const { related, ...meta } = scene;
      scenes.push({ ...meta, related: related.map(localId) });
      sources.set(scene.id, extra);
    }
    for (const item of extraLibrary.components) {
      const id = localId(item.id);
      const matches = item.scenes.filter(scene => ids.has(scene));
      if (!matches.length) continue;
      const previous = components.get(id);
      const existing = previous?.scenes ?? [];
      components.set(id, { ...item, ...previous, id, scenes: [...existing, ...matches] });
    }
    for (const tag of extraLibrary.categories) {
      const id = localId(tag.id);
      const previous = categories.get(id);
      const items = [...new Set([...(previous?.components ?? []), ...tag.components.map(localId)])]
        .filter(item => components.has(item));
      if (items.length) categories.set(id, { ...tag, ...previous, id, components: items });
    }
    for (const addon of enabled) {
      const { name, namespaces } = addons[addon];
      const addonScenes = new Set(available.filter(scene => namespaces.includes(scene.namespace)).map(scene => scene.id));
      const items = [...components.values()].filter(item => item.scenes.some(id => addonScenes.has(id)));
      if (items.length) categories.set('addon:' + addon, {
        id: 'addon:' + addon, name, icon: '../icons/addon-' + addon + '.webp', components: items.map(item => item.id),
      });
    }
  }

  // An embedded calculator can target a specific chapter series without loading the whole component library.
  const scoped = focus.length ? focus.map(id => components.get(id)).filter(Boolean) : [...components.values()];
  if (!scoped.length) throw new Error('No Ponder is available for this item.');
  for (const item of scoped) {
    item.scenes = [...new Set(item.scenes)];
    if (params.get('only') === '1' && selected && item.scenes.includes(selected)) item.scenes = [selected];
  }
  return {
    catalog: { ...base, scenes, categories: [...categories.values()], components: scoped },
    sources,
    embedded: params.has('embed'),
  };
}
