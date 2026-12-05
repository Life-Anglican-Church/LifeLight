const $ = id => document.getElementById(id);
const api = window.remote;
const selected = new Set();
const paints = [['#5b3fbd','#31285a'],['#a74619','#582144'],['#9b267b','#42175e'],
  ['#087289','#202f72'],['#28753b','#174852'],['#a33745','#672b2d'],['#474eb3','#222547']];
const sliderNames = { dimmer: 'Intensity', pan: 'Pan', tilt: 'Tilt' };
let mode;
let snapshot;
let fingerprint;
let deskStatus = 'disconnected';
let live = false;
let lastError;
let busy = false;
let folder;
let view = 'scenes';
let messageTimer;
let editingSlider = false;
let requestGeneration = 0;

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function option(value, text) {
  const el = node('option', text);
  el.value = value;
  return el;
}

function button(text, action) {
  const el = node('button', text);
  el.onclick = action;
  return el;
}

function report(text) {
  clearTimeout(messageTimer);
  $('message').textContent = text || '';
  $('message').hidden = !text;
  if (text) messageTimer = setTimeout(() => { $('message').hidden = true; }, 6000);
}

function canControl() {
  return !busy && (mode === 'demo' || (live && deskStatus === 'connected'));
}

function paint(scene) {
  const index = snapshot.scenes.indexOf(scene);
  const [a,b] = paints[Math.max(0,index) % paints.length];
  return 'linear-gradient(135deg,' + a + ',' + b + ')';
}

function setView(next) {
  view = next;
  $('scenes').hidden = next !== 'scenes';
  $('fixtures').hidden = next !== 'fixtures';
  $('scene-tab').setAttribute('aria-pressed', String(next === 'scenes'));
  $('fixture-tab').setAttribute('aria-pressed', String(next === 'fixtures'));
  $('workspace').scrollTop = 0;
  if (next === 'fixtures') requestAnimationFrame(drawFootprints);
}

function showConsole() {
  $('welcome').hidden = true;
  $('console').hidden = false;
  setView(view);
}

function connectionStatus() {
  if (mode === 'demo') return 'Demo · Offline';
  return {
    disconnected: 'Disconnected',
    reconnecting: 'Reconnecting…',
    connected: live ? 'Connected · Live Control' : 'Connected · Monitor Mode',
    revoked: 'Device approval expired or revoked · pair again at the desk',
    incompatible: 'Incompatible host version · Monitor Mode',
    unavailable: 'Controls unavailable at the desk · Monitor Mode',
    stale: 'Show state outdated · synchronising…'
  }[deskStatus] + (snapshot?.hostRole === 'backup' && deskStatus === 'connected' ? ' · Backup desk' : '');
}

function renderScenes() {
  if (!snapshot.folders.includes(folder)) folder = snapshot.folders[0];
  $('folders').replaceChildren(...snapshot.folders.map(name => option(name, name)));
  $('folders').value = folder ?? '';
  const scenes = snapshot.scenes.filter(scene => !folder || scene.folder === folder);
  $('scene-grid').replaceChildren(...scenes.map(scene => {
    const tile = button(scene.name, () => send({ op: 'cue', sceneId: scene.id }));
    tile.className = 'scene';
    tile.style.setProperty('--paint', paint(scene));
    const isCurrent = scene.id === snapshot.sceneId;
    tile.setAttribute('aria-current', String(isCurrent));
    if (isCurrent) tile.append(node('small', 'Live'));
    tile.disabled = !canControl() || !scene.playable;
    return tile;
  }));
}

function renderFixtures() {
  const fixtures = snapshot.fixtures;
  const groups = [...new Set(fixtures.map(item => item.group).filter(Boolean))];
  $('groups').replaceChildren(option('', 'Select group'), ...groups.map(name => option(name, name)));
  $('individual').replaceChildren(option('', 'Select fixture'), ...fixtures.map(item => option(item.id, item.name)));
  if (selected.size === 1) $('individual').value = [...selected][0];
  $('clear').hidden = selected.size === 0;
  const pins = fixtures.flatMap((fixture, index) => {
    const { id, name, position, levels, colour } = fixture;
    if (!position) return [];
    const pin = button(String(index + 1), event => selectFixture(id, event.ctrlKey || event.metaKey));
    pin.className = 'pin';
    pin.title = name;
    pin.setAttribute('aria-label', name);
    pin.setAttribute('aria-pressed', String(selected.has(id)));
    pin.style.left = 'clamp(14px,' + (position.x * 100) + '%,calc(100% - 14px))';
    pin.style.top = 'clamp(14px,' + (position.y * 100) + '%,calc(100% - 14px))';
    const level = (levels['dimmer:1'] ?? 100) / 100;
    const rgb = (colour ?? [245,240,223]).map(value => Math.round(value * level));
    pin.style.setProperty('--pin', 'rgb(' + rgb.join(',') + ')');
    pin.style.setProperty('--pin-text', (rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722) > 135 ? '#0a0a12' : '#fff');
    return [pin];
  });
  $('pins').replaceChildren(...pins);
  $('footprints').parentElement.hidden = !fixtures.some(item => (item.effectiveFootprint ?? item.footprint));
  renderControls(fixtures.filter(item => selected.has(item.id)));
  drawFootprints();
}

function drawFootprints() {
  const canvas = $('stage').querySelector('canvas');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = Math.min(2, devicePixelRatio);
  const w = canvas.width = Math.round(width * scale);
  const h = canvas.height = Math.round(height * scale);
  if (!$('footprints').checked) return;
  const ctx = canvas.getContext('2d');
  ctx.globalCompositeOperation = 'screen';
  for (const item of snapshot?.fixtures ?? []) {
    const f = Object.hasOwn(item, 'effectiveFootprint') ? item.effectiveFootprint : item.footprint;
    const output = item.footprintOutput;
    if (!f || !output?.some(n => n > 0)) continue;
    const peak = Math.max(...output);
    const rgb = output.map(value => Math.round(value * 255 / peak));
    const spread = .08 + (1 - f.softness) * .72;
    ctx.save();
    ctx.translate(f.x*w, f.y*h);
    ctx.rotate(f.angle * Math.PI / 180);
    ctx.scale(f.width*w, f.height*h);
    ctx.translate(-.5,-.5);
    const radius = Math.max(f.hotspotY,1-f.hotspotY);
    const radial = f.falloff === 'Radial';
    const gradient = radial ? ctx.createRadialGradient(f.hotspotX,f.hotspotY,0,f.hotspotX,f.hotspotY,.72)
      : ctx.createLinearGradient(0,f.hotspotY-radius,0,f.hotspotY+radius);
    const stops = radial ? [[0,.86],[spread,.47],[1,0]]
      : [[0,0],[(1-spread)/2,.47],[.5,.86],[(1+spread)/2,.47],[1,0]];
    for (const [stop,alpha] of stops) gradient.addColorStop(stop, 'rgba(' + rgb + ',' + (alpha * peak / 255) + ')');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    if (f.shape === 'Ellipse') ctx.ellipse(.5,.5,.5,.5,0,0,2*Math.PI);
    else if (f.shape === 'Rectangle') ctx.rect(0,0,1,1);
    else { ctx.moveTo(.5,0); ctx.lineTo(1,1); ctx.lineTo(0,1); ctx.closePath(); }
    ctx.fill();
    ctx.restore();
  }
}

function renderControls(fixtures) {
  const controls = $('controls');
  controls.replaceChildren();
  if (!fixtures.length) {
    controls.append(node('h2', 'Fixture controls'), node('p', 'Select a fixture or group.'));
    return;
  }
  const ids = fixtures.map(item => item.id);
  const enabled = canControl();
  const held = fixtures.filter(item => item.held).map(item => item.id);
  controls.append(node('h2', fixtures.length === 1 ? fixtures[0].name : fixtures.length + ' fixtures selected'),
    node('p', held.length ? 'Holding adjustments' : 'Following scene'));
  const keys = Object.keys(fixtures[0].levels).filter(key => fixtures.every(item => Object.hasOwn(item.levels,key)));
  for (const key of keys) {
    const label = node('label');
    label.className = 'slider';
    const [role, index] = key.split(':');
    const text = (sliderNames[role] ?? role) + (index === '1' ? '' : ' ' + index);
    const first = fixtures[0].levels[key];
    const initial = fixtures.every(item => item.levels[key] === first) ? first + '%' : 'Mixed';
    const value = node('output', initial);
    const slider = node('input');
    slider.setAttribute('aria-label', text);
    slider.type = 'range';
    slider.value = first;
    slider.disabled = !enabled;
    slider.onpointerdown = () => { editingSlider = true; };
    slider.oninput = () => { value.textContent = slider.value + '%'; };
    slider.onchange = () => send({ op: 'adjust', ids, key, value: Number(slider.value) });
    label.append(node('span', text), value, slider);
    controls.append(label);
  }
  if (fixtures.every(item => item.colour)) {
    const label = node('label', 'Colour');
    label.className = 'colour';
    const input = node('input');
    input.type = 'color';
    input.disabled = !enabled;
    input.value = '#' + fixtures[0].colour.map(n => n.toString(16).padStart(2,'0')).join('');
    input.onchange = () => send({ op: 'colour', ids, rgb: input.value.slice(1).match(/../g).map(hex => parseInt(hex,16)) });
    label.append(input);
    controls.append(label);
  }
  if (held.length) {
    const release = button('Release selection', () => send({ op: 'release', ids: held }));
    release.disabled = !enabled || snapshot.dark;
    controls.append(release);
  }
}

function render() {
  $('desk-status').textContent = connectionStatus();
  $('go-live').hidden = mode === 'demo';
  $('go-live').textContent = live ? 'Monitor Mode' : 'Go Live';
  $('go-live').setAttribute('aria-pressed', String(live));
  $('go-live').disabled = busy || (!live && (deskStatus !== 'connected' || snapshot?.permission === 'viewer'));
  $('master-control').hidden = !Number.isFinite(snapshot?.master);
  $('master').disabled = !canControl();
  if (Number.isFinite(snapshot?.master) && !editingSlider) {
    $('master').value = Math.round(snapshot.master * 100);
    $('master-value').value = $('master').value + '%';
  }
  if (!snapshot) {
    $('cue').textContent = deskStatus === 'reconnecting' ? 'Connecting to desk…' : connectionStatus();
    return;
  }
  const scene = snapshot.scenes.find(item => item.id === snapshot.sceneId);
  $('cue').textContent = scene?.name ?? 'No scene selected';
  const current = $('cue').parentElement;
  current.style.setProperty('--cue', scene ? paint(scene) : 'var(--panel)');
  current.style.setProperty('--cue-ink', scene ? '#fff' : 'var(--ink)');
  const held = snapshot.fixtures.filter(item => item.held).map(item => item.id);
  $('release-all').hidden = !held.length;
  $('release-all').disabled = !canControl() || snapshot.dark;
  $('release-all').onclick = () => send({ op: 'release', ids: held });
  renderScenes();
  for (const id of selected) if (!snapshot.fixtures.some(item => item.id === id)) selected.delete(id);
  renderFixtures();
}

function selectFixture(id, modifier) {
  if (modifier || $('multi').checked) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  } else {
    selected.clear();
    selected.add(id);
  }
  renderFixtures();
}

function applyResult(result, poll = false) {
  const previousStatus = deskStatus;
  const previousLive = live;
  deskStatus = result.status;
  live = result.live;
  if (result.error && (!poll || lastError !== result.error)) report(result.error);
  if (!poll || result.error) lastError = result.error;
  if (poll && !result.error && deskStatus === 'connected') lastError = undefined;
  if (poll && previousLive && !live && !result.error) report('Returned to Monitor Mode. Press Go Live to resume.');
  const statusChanged = previousStatus !== deskStatus || previousLive !== live;
  if (!result.snapshot) return statusChanged;
  const { sequence, frame, channelFrame, captureFrame, profiles, ...next } = result.snapshot;
  if (poll && !statusChanged && (editingSlider || document.activeElement?.type === 'color')) return false;
  const key = JSON.stringify(next);
  const changed = statusChanged || key !== fingerprint;
  snapshot = next;
  fingerprint = key;
  return changed;
}

let polling = false;
async function refresh() {
  if (mode !== 'live' || busy || polling) return;
  polling = true;
  const generation = requestGeneration;
  try {
    const result = await api.state();
    if (mode === 'live' && generation === requestGeneration && !busy && applyResult(result, true)) render();
  } catch {
    if (mode === 'live' && generation === requestGeneration) {
      await api.mode(false).catch(() => {});
      if (generation === requestGeneration && applyResult({ status: 'reconnecting', live: false, error: 'Could not reach the desk.' }, true)) render();
    }
  } finally { polling = false; }
}

async function send(command) {
  if (!canControl()) return;
  if (mode === 'demo') {
    snapshot = demoState(command);
    render();
    return;
  }
  busy = true;
  requestGeneration++;
  command.revision = snapshot.revision;
  try {
    const result = await api.command(command);
    if (mode !== 'live') return;
    applyResult(result);
  } catch (error) {
    await api.mode(false).catch(() => {});
    applyResult({status: 'reconnecting', live: false, error: error.message});
  }
  finally {
    busy = false;
    render();
    refresh();
  }
}

function openLive() {
  mode = 'live';
  requestGeneration++;
  snapshot = undefined;
  live = false;
  lastError = undefined;
  deskStatus = 'reconnecting';
  fingerprint = undefined;
  selected.clear();
  $('cue').textContent = 'Connecting to desk…';
  $('release-all').hidden = true;
  $('cue').parentElement.style.removeProperty('--cue');
  $('cue').parentElement.style.removeProperty('--cue-ink');
  $('scene-grid').replaceChildren();
  $('folders').replaceChildren();
  $('pins').replaceChildren();
  $('groups').replaceChildren();
  $('individual').replaceChildren();
  $('clear').hidden = true;
  $('footprints').parentElement.hidden = true;
  $('controls').replaceChildren();
  showConsole();
  render();
  refresh();
}

$('pair').onclick = () => { $('pair-error').hidden = true; $('pairing').showModal(); };
$('cancel').onclick = () => $('pairing').close();
$('pairing').querySelector('form').onsubmit = async event => {
  event.preventDefault();
  $('submit').disabled = true;
  $('pair-error').hidden = true;
  try {
    await api.pair($('device').value);
    $('retry').hidden = false;
    $('pairing').close();
    openLive();
  } catch (error) {
    $('pair-error').textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    $('pair-error').hidden = false;
  } finally { $('submit').disabled = false; }
};
$('retry').onclick = openLive;
$('connection').onclick = async () => {
  if (busy) return;
  const wasLive = mode === 'live';
  mode = undefined;
  requestGeneration++;
  if (wasLive) await api.mode(false).catch(() => {});
  live = false;
  $('console').hidden = true;
  $('welcome').hidden = false;
};
$('demo').onclick = () => {
  mode = 'demo';
  snapshot = demoState();
  live = false;
  selected.clear();
  showConsole();
  render();
};
$('go-live').onclick = async () => {
  if (busy || mode !== 'live') return;
  busy = true;
  requestGeneration++;
  try { applyResult(await api.mode(!live)); }
  catch (error) {
    await api.mode(false).catch(() => {});
    applyResult({ status: 'reconnecting', live: false, error: error.message });
  } finally { busy = false; render(); }
};
$('master').onpointerdown = () => { editingSlider = true; };
$('master').oninput = () => { $('master-value').value = $('master').value + '%'; };
$('master').onchange = () => send({ op: 'master', value: Number($('master').value) });
$('scene-tab').onclick = () => setView('scenes');
$('fixture-tab').onclick = () => setView('fixtures');
$('folders').onchange = event => { folder = event.target.value; renderScenes(); };
$('groups').onchange = event => {
  const group = event.target.value;
  if (!$('multi').checked) selected.clear();
  for (const item of snapshot.fixtures) if (group && item.group === group) selected.add(item.id);
  renderFixtures();
};
$('individual').onchange = event => { if (event.target.value) selectFixture(event.target.value, false); };
$('clear').onclick = () => { selected.clear(); renderFixtures(); };
$('pins').onclick = event => { if (event.target === $('pins')) $('clear').click(); };
$('footprints').onchange = drawFootprints;
document.addEventListener('pointerup', () => { editingSlider = false; });
document.addEventListener('pointercancel', () => { editingSlider = false; });
new ResizeObserver(drawFootprints).observe($('stage'));
const setTheme = isLight => {
  document.documentElement.classList.toggle('light', isLight);
  localStorage.setItem('light', String(isLight));
};
$('theme').onclick = () => setTheme(!document.documentElement.classList.contains('light'));
setTheme(localStorage.getItem('light') === 'true');
api?.approved().then(approved => {
  $('retry').hidden = !approved;
  if (approved && !mode && !$('pairing').open) openLive();
}).catch(error => report(error.message));
setInterval(refresh, 1100);
