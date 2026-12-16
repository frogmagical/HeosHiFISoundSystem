/* Connection settings are shared; operation settings belong to this action. */
let socket, context, actionId, definition = {}, controller = 'Keypad', currentDeviceSettings;
const el = id => document.getElementById(id);
// Keys whose image follows device state; others always show the manifest or user-defined icon.
const liveKeys = ['mute', 'play-pause', 'optical', 'hdmi', 'analog', 'heos-queue', 'nowplaying', 'current-input', 'volume-limit', 'bass', 'treble', 'direct', 'bass-boost', 'sound-mode', 'digital-filter'];
function send(payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: 'sendToPlugin', action: actionId, context, payload }));
}
function fields() {
  const legacy = definition.id === 'control';
  const op = legacy ? el('operation').value : definition.operation;
  const dial = controller === 'Encoder';
  const native = definition.deviceSettings || (legacy && ['bass', 'treble', 'direct', 'bassBoost', 'soundMode', 'digitalFilter', 'volumeLimit'].includes(op));
  const tone = ['bass', 'treble'].includes(op);
  el('actionName').textContent = definition.name || 'このアクション';
  el('operationRow').hidden = !legacy;
  el('inputRow').hidden = !legacy || op !== 'input';
  el('stepRow').hidden = !(['volume_up', 'volume_down'].includes(op) || (dial && (tone || definition.family === 'volume' || (legacy && op === 'mute'))));
  el('valueRow').hidden = !tone || dial;
  el('modeRow').hidden = dial || !['soundMode', 'digitalFilter'].includes(op);
  el('customIconRow').hidden = dial || !liveKeys.includes(definition.id);
  el('actionHelp').textContent = definition.help || '';
  el('readPanel').hidden = !native && !legacy && op !== 'input_cycle';
  el('refresh').textContent = native ? '本体状態を読む' : '入力一覧を更新';
  el('deviceState').hidden = !native;
  el('nativeHelp').hidden = !native;
  el('nativeHelp').textContent = op === 'volumeLimit' ? '読み取り専用。本体のAPI値を表示し、通常音量を制限しません。' : '本体へ保存される設定です。書込は実機未検証。保存ボタンは配置設定だけを保存し、本体変更は配置した操作アクションで実行します。';
  const old = el('mode').value;
  el('mode').replaceChildren(new Option('順送り', ''));
  const choices = (op === 'soundMode' ? currentDeviceSettings?.soundModes : currentDeviceSettings?.digitalFilters) || [];
  for (const name of choices) el('mode').add(new Option(name, name));
  el('mode').value = old;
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
      el('step').value = settings.step || 1; el('value').value = settings.value ?? 0;
      el('input').replaceChildren(new Option('選択してください', ''));
      for (const input of payload.inputs || []) el('input').add(new Option(input.name, input.id));
      el('input').value = settings.input || '';
      currentDeviceSettings = payload.deviceSettings;
      fields(); el('mode').value = settings.mode || '';
      const d = currentDeviceSettings, op = definition.operation || settings.operation;
      const labels = { bass: 'Bass', treble: 'Treble', direct: 'Direct', bassBoost: 'Bass Boost', soundMode: 'Sound Mode', digitalFilter: 'Digital Filter', volumeLimit: 'Volume Limit（本体API値）' };
      el('deviceState').textContent = d && labels[op] ? `${labels[op]}: ${d[op] ?? '--'}${['bass', 'treble'].includes(op) ? ' dB' : ''}` : '';
      el('refresh').disabled = false;
      el('message').textContent = payload.saved ? '保存しました。' : '設定を表示しました。';
    }
    if (payload.kind === 'devices') {
      el('devices').replaceChildren(new Option('選択してください', ''));
      for (const player of payload.players) el('devices').add(new Option(`${player.name} (${player.serial})`, player.serial));
      el('scan').disabled = false; el('message').textContent = `${payload.players.length}台を検出。選択して保存してください。`;
    }
    if (payload.kind === 'error') { el('message').textContent = payload.message; el('scan').disabled = false; el('refresh').disabled = false; }
  };
};
el('operation').onchange = fields;
el('devices').onchange = () => { el('serial').value = el('devices').value; };
el('scan').onclick = () => { el('scan').disabled = true; el('message').textContent = '検出中…'; send({ kind: 'scan', localAddress: el('localAddress').value }); };
el('refresh').onclick = () => { el('refresh').disabled = true; el('message').textContent = '読み取り中…'; send({ kind: 'refresh' }); };
el('save').onclick = () => {
  const settings = {};
  if (definition.id === 'control') { settings.operation = el('operation').value; if (!el('inputRow').hidden) settings.input = el('input').value; }
  if (!el('stepRow').hidden) {
    const step = Number(el('step').value);
    if (!Number.isInteger(step) || step < 1 || step > 5) { el('message').textContent = '操作幅は1〜5の整数です。'; return; }
    settings.step = step;
  }
  if (!el('valueRow').hidden) {
    const value = Number(el('value').value);
    if (!Number.isInteger(value) || value < -5 || value > 5) { el('message').textContent = 'EQ値は-5〜+5の整数です。'; return; }
    settings.value = value;
  }
  if (!el('modeRow').hidden) settings.mode = el('mode').value;
  if (!el('customIconRow').hidden && el('customIcon').checked) settings.customIcon = true;
  send({ kind: 'save', config: { schemaVersion: 2, serial: el('serial').value, localAddress: el('localAddress').value, writesEnabled: el('enabled').checked }, actionSettings: settings });
};
fields();
