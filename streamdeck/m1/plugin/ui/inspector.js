/* Connection settings are shared (explicit save); action settings belong to this action and save on change. */
let socket, context, actionId, definition = {}, controller = 'Keypad', currentDeviceSettings, opened = false;
const el = id => document.getElementById(id);
// Keys whose image follows device state; others always show the manifest or user-defined icon.
const liveKeys = ['mute', 'play-pause', 'optical', 'hdmi', 'analog', 'heos-queue', 'spotify-connect', 'nowplaying', 'current-input', 'volume-limit', 'bass', 'treble', 'direct', 'bass-boost', 'sound-mode', 'digital-filter'];
const refreshButtons = [...document.querySelectorAll('.refresh')];
function send(payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: 'sendToPlugin', action: actionId, context, payload }));
}
const signed = v => `${v > 0 ? '+' : ''}${v} dB`;
function outputs() { el('stepOut').textContent = el('step').value; el('valueOut').textContent = signed(Number(el('value').value)); }
function fields() {
  const legacy = definition.id === 'control';
  const op = legacy ? el('operation').value : definition.operation;
  const dial = controller === 'Encoder';
  const tone = ['bass', 'treble'].includes(op);
  el('operationRow').hidden = !legacy;
  el('inputRow').hidden = !legacy || op !== 'input';
  el('stepRow').hidden = !(['volume_up', 'volume_down'].includes(op) || (dial && (tone || definition.id === 'tone' || op === 'volumeLimit' || definition.family === 'volume' || (legacy && op === 'mute'))));
  el('valueRow').hidden = !tone || dial;
  el('modeRow').hidden = dial || !['soundMode', 'digitalFilter'].includes(op);
  el('customIconRow').hidden = dial || !liveKeys.includes(definition.id);
  el('spotifyRows').hidden = definition.id !== 'spotify-connect';
  const old = el('mode').value;
  el('mode').replaceChildren(new Option('順送り', ''));
  const choices = (op === 'soundMode' ? currentDeviceSettings?.soundModes : currentDeviceSettings?.digitalFilters) || [];
  for (const name of choices) el('mode').add(new Option(name, name));
  if (old && !choices.includes(old)) el('mode').add(new Option(old, old));
  el('mode').value = old;
}
// Settings of the visible action rows only; sliders are always within range.
function actionSettings() {
  const settings = {};
  if (definition.id === 'control') { settings.operation = el('operation').value; if (!el('inputRow').hidden) settings.input = el('input').value; }
  if (!el('stepRow').hidden) settings.step = Number(el('step').value);
  if (!el('valueRow').hidden) settings.value = Number(el('value').value);
  if (!el('modeRow').hidden) settings.mode = el('mode').value;
  if (!el('customIconRow').hidden && el('customIcon').checked) settings.customIcon = true;
  return settings;
}
// Stores the action's own settings only: no connection change and no command to the amplifier.
const saveAction = () => send({ kind: 'action', actionSettings: actionSettings() });
const busy = on => { for (const b of [el('scan'), el('spotifyLogin'), el('spotifyRefresh'), ...refreshButtons]) b.disabled = on; };
// Spotify device names; the saved one stays selectable even when Spotify does not list it right now.
function spotifyDevices(names, saved) {
  el('spotifyDevice').replaceChildren(new Option('選択してください', ''));
  for (const name of new Set([...names, ...(saved ? [saved] : [])])) el('spotifyDevice').add(new Option(name, name));
  el('spotifyDevice').value = saved || '';
}
window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
  context = uuid; actionId = JSON.parse(actionInfo).action;
  socket = new WebSocket(`ws://127.0.0.1:${port}`);
  socket.onopen = () => { socket.send(JSON.stringify({ event: registerEvent, uuid })); send({ kind: 'load' }); };
  socket.onmessage = event => {
    const { payload } = JSON.parse(event.data);
    if (!payload) return;
    if (payload.kind === 'config') {
      el('serial').value = payload.config.serial;
      el('enabled').checked = payload.config.writesEnabled;
      el('localAddress').value = payload.config.localAddress;
      definition = payload.definition || {}; controller = payload.controller || 'Keypad';
      const settings = payload.actionSettings || {};
      el('operation').value = settings.operation || 'play_pause';
      el('customIcon').checked = settings.customIcon === true;
      el('step').value = settings.step || 1; el('value').value = settings.value ?? 0; outputs();
      el('input').replaceChildren(new Option('選択してください', ''));
      for (const input of payload.inputs || []) el('input').add(new Option(input.name, input.id));
      el('input').value = settings.input || '';
      currentDeviceSettings = payload.deviceSettings;
      fields(); el('mode').value = settings.mode || '';
      el('status').textContent = !payload.config.serial ? '未設定' : payload.connected === false ? '未接続' : payload.config.writesEnabled ? '' : '操作無効';
      // Unconfigured: open the connection settings once so first-time setup is reachable.
      if (!opened) { opened = true; if (!payload.config.serial) el('connection').open = true; }
      const sp = payload.spotify || {};
      el('spotifyClient').value = sp.clientId || '';
      el('spotifyLogin').textContent = sp.loggedIn ? '再ログイン' : 'ログイン';
      el('spotifyHelp').hidden = !!sp.loggedIn;
      spotifyDevices([], sp.device);
      busy(false); el('message').textContent = '';
      if (definition.id === 'spotify-connect' && sp.loggedIn) { busy(true); send({ kind: 'spotifyDevices' }); }
    }
    if (payload.kind === 'spotifyDevices') {
      busy(false); spotifyDevices(payload.devices.map(d => d.name), el('spotifyDevice').value);
      el('message').textContent = payload.devices.length ? '' : 'Spotifyのデバイスが見つかりません。Spotifyアプリを開いてから更新してください。';
    }
    if (payload.kind === 'devices') {
      el('devices').replaceChildren(new Option('選択してください', ''));
      for (const player of payload.players) el('devices').add(new Option(`${player.name} (${player.serial})`, player.serial));
      busy(false); el('message').textContent = payload.players.length ? '' : 'M1が見つかりません。';
    }
    if (payload.kind === 'error') { el('message').textContent = payload.message; busy(false); }
  };
};
el('operation').onchange = () => { fields(); saveAction(); };
for (const id of ['input', 'mode', 'customIcon', 'step', 'value']) el(id).addEventListener('change', saveAction);
el('step').oninput = el('value').oninput = outputs;
el('devices').onchange = () => { el('serial').value = el('devices').value; };
el('scan').onclick = () => { busy(true); el('message').textContent = ''; send({ kind: 'scan', localAddress: el('localAddress').value }); };
for (const b of refreshButtons) b.onclick = () => { busy(true); el('message').textContent = ''; send({ kind: 'refresh' }); };
el('spotifyLogin').onclick = () => { busy(true); el('message').textContent = 'ブラウザでSpotifyにログインしてください。'; send({ kind: 'spotifyLogin', clientId: el('spotifyClient').value }); };
el('spotifyRefresh').onclick = () => { busy(true); el('message').textContent = ''; send({ kind: 'spotifyDevices' }); };
el('spotifyDevice').onchange = () => send({ kind: 'spotifyDevice', device: el('spotifyDevice').value });
el('save').onclick = () => send({ kind: 'save', config: { schemaVersion: 2, serial: el('serial').value, localAddress: el('localAddress').value, writesEnabled: el('enabled').checked }, actionSettings: actionSettings() });
fields();
