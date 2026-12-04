const byId = id => document.getElementById(id);

export function installNavigation(catalog, activate) {
  const { components, iconAtlas } = catalog;
  const byComponent = new Map(components.map(item => [item.id, item]));
  const scenes = new Map(catalog.scenes.map(scene => [scene.id, scene]));
  const search = byId('component-search'), grid = byId('components'), list = byId('scene-list');
  const previous = byId('previous-scene'), next = byId('next-scene');
  let currentComponent, position = 0, category = '';

  function sprite(item) {
    const image = document.createElement('span');
    image.className = 'component-icon';
    image.setAttribute('aria-hidden', 'true');
    if (item.sprite == null) {
      if (item.icon) {
        image.style.backgroundImage = `url("${item.icon}")`;
        image.style.backgroundSize = 'contain';
      }
      return image;
    }
    const { sprite } = item;
    image.style.backgroundImage = `url("${iconAtlas.image}")`;
    image.style.backgroundSize = iconAtlas.columns * 27 + 'px ' + iconAtlas.rows * 27 + 'px';
    image.style.backgroundPosition = -sprite % iconAtlas.columns * 27 + 'px ' + -Math.floor(sprite / iconAtlas.columns) * 27 + 'px';
    return image;
  }

  function populateItems() {
    const query = search.value.trim().toLowerCase();
    const group = groups.find(entry => entry.id === category);
    const members = group.id ? new Set(group.components) : null;
    let visible = 0;
    for (const { item, button } of tiles) {
      button.hidden = (members && !members.has(item.id))
        || (!item.name.toLowerCase().includes(query) && !item.id.includes(query.replaceAll(' ', '_')));
      button.setAttribute('aria-pressed', String(item === currentComponent));
      visible += Number(!button.hidden);
    }
    byId('no-components').hidden = visible !== 0;
  }

  function openComponent(id) {
    const entry = byComponent.get(id);
    if (!entry) return false;
    if (entry !== currentComponent) choose(entry);
    search.value = '';
    if (category && !groups.find(group => group.id === category).components.includes(id)) {
      category = '';
      pressCategory();
    }
    populateItems();
    return true;
  }

  function relatedLinks(scene, component) {
    const related = byId('related');
    const entries = scene.related.map(id => byComponent.get(id)).filter(item => item && item !== component);
    byId('related-section').hidden = entries.length === 0;
    related.replaceChildren(...entries.map(item => {
      const link = document.createElement('a');
      link.className = 'related-item';
      link.href = '?' + new URLSearchParams({ component: item.id, scene: item.scenes[0] });
      link.append(sprite(item), item.name);
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openComponent(item.id);
      });
      return link;
    }));
  }

  function choose(component, index = 0, initialTick, writeUrl = true) {
    currentComponent = component;
    position = index;
    const selected = scenes.get(component.scenes[position]);
    byId('scene-title').textContent = selected.title;
    const source = byId('scene-source');
    source.hidden = !selected.source;
    if (selected.source) source.href = selected.source;
    byId('scene-position').textContent = `${component.name} · ${position + 1} / ${component.scenes.length}`;
    previous.disabled = position === 0;
    next.disabled = position === component.scenes.length - 1;

    populateItems();
    relatedLinks(selected, component);
    list.replaceChildren(...component.scenes.map((id, i) => {
      const scene = scenes.get(id);
      const row = document.createElement('li'), button = document.createElement('button');
      const name = document.createElement('span'), kind = document.createElement('small');
      button.type = 'button';
      button.className = 'scene-choice';
      button.setAttribute('aria-current', String(i === position));
      name.textContent = scene.title;
      kind.textContent = scene.animated ? 'Animated' : 'Schematic';
      button.append(name, kind);
      button.addEventListener('click', () => choose(component, i));
      row.append(button);
      return row;
    }));
    if (writeUrl) {
      const parameters = new URLSearchParams({ component: component.id, scene: selected.id });
      if (new URLSearchParams(location.search).get('playback') === 'recording') parameters.set('playback', 'recording');
      history.replaceState(null, '', '?' + parameters);
    }
    activate(selected, component.id, initialTick);
  }

  const tiles = components.map(item => {
    const button = document.createElement('button'), name = document.createElement('span');
    button.type = 'button';
    button.className = 'component';
    button.title = item.name;
    button.dataset.component = item.id;
    name.textContent = item.name;
    button.append(sprite(item), name);
    button.addEventListener('click', () => choose(item, item === currentComponent ? position : 0));
    grid.append(button);
    return { item, button };
  });
  const groups = [{ id: '', name: 'All blocks' }, ...catalog.categories.filter(category =>
    category.components.some(id => byComponent.has(id)))];
  const categoryButtons = groups.map(group => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category';
    if (group.sprite != null) button.append(sprite(group));
    button.append(group.name);
    button.addEventListener('click', () => {
      category = group.id;
      byId('components').scrollTop = 0;
      pressCategory();
      populateItems();
    });
    byId('categories').append(button);
    return button;
  });
  function pressCategory() {
    categoryButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(groups[index].id === category)));
  }
  pressCategory();
  search.addEventListener('input', populateItems);
  previous.addEventListener('click', () => choose(currentComponent, position - 1));
  next.addEventListener('click', () => choose(currentComponent, position + 1));

  const params = new URLSearchParams(location.search);
  const id = params.get('scene');
  const component = components.find(item => item.id === params.get('component'))
    ?? components.find(item => item.scenes.includes(id))
    ?? components.find(item => item.id === 'shaft') ?? components[0];
  const tick = params.has('tick') ? Number(params.get('tick')) || 0 : undefined;
  choose(component, Math.max(0, component.scenes.indexOf(id)), tick, false);
  const activeTile = tiles.find(tile => tile.item === component)?.button;
  if (activeTile && activeTile.offsetTop > grid.offsetTop + grid.clientHeight - activeTile.offsetHeight) {
    grid.scrollTop = activeTile.offsetTop - grid.offsetTop;
  }
  return { openComponent, getComponent: id => byComponent.get(id) };
}
