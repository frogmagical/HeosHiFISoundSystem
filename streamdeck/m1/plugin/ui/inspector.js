/* Local Stream Deck property inspector. */
let socket, context, actionId, family = 'volume', currentDeviceSettings;
const el = id => document.getElementById(id);
function send(payload) { if (socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ event: 'sendToPlugin', action: actionId, context, payload })); }
function fields() { const op = el('operation').value; el('operationRow').hidden = family !== 'control'; el('inputRow').hidden = family !== 'control' || op !== 'input'; el('stepRow').hidden = family === 'nowplaying'; el('valueRow').hidden = family !== 'control' || !['bass', 'treble'].includes(op); el('modeRow').hidden = family !== 'control' || !['soundMode', 'digitalFilter'].includes(op); el('actionHelp').textContent = family === 'volume' ? '回転で音量、押下/ボタンでミュート。高速回転はまとめて送信します。' : family === 'nowplaying' ? '曲情報とアートを表示。押下で再生/一時停止、ダイヤル回転で前/次の曲。' : 'ボタンは選択した操作。ダイヤルは入力・EQ・モードを増減/順送り、再生系では曲戻し/送り。'; const old = el('mode').value; el('mode').replaceChildren(new Option('順送り', '')); for (const name of (op === 'soundMode' ? currentDeviceSettings?.soundModes : currentDeviceSettings?.digitalFilters) || [])
    el('mode').add(new Option(name, name)); el('mode').value = old; }
window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => { context = uuid; actionId = JSON.parse(actionInfo).action; socket = new WebSocket('ws://127.0.0.1:' + port); socket.onopen = () => { socket.send(JSON.stringify({ event: registerEvent, uuid })); send({ kind: 'load' }); }; socket.onmessage = event => { const { payload } = JSON.parse(event.data); if (!payload)
    return; if (payload.kind === 'config') {
    el('serial').value = payload.config.serial;
    el('enabled').checked = payload.config.writesEnabled;
    el('localAddress').value = payload.config.localAddress;
    family = payload.family || 'volume';
    const s = payload.actionSettings || {};
    el('operation').value = s.operation || 'play_pause';
    el('step').value = s.step || 1;
    el('value').value = s.value ?? 0;
    const selected = s.input || el('input').value;
    el('input').replaceChildren(new Option('選択してください', ''));
    for (const input of payload.inputs || [])
        el('input').add(new Option(input.name, input.id));
    el('input').value = selected;
    currentDeviceSettings = payload.deviceSettings;
    fields();
    el('mode').value = s.mode || '';
    const d = currentDeviceSettings;
    el('deviceState').textContent = d ? 'Bass: ' + (d.bass ?? '--') + ' dB / Treble: ' + (d.treble ?? '--') + ' dB\nVolume Limit（本体API値）: ' + (d.volumeLimit ?? '--') + '\nSound: ' + d.soundMode + ' / Direct: ' + d.direct + '\nFilter: ' + d.digitalFilter + (d.errors.length ? '\n' + d.errors.join('\n') : '') : '';
    el('refresh').disabled = false;
    el('message').textContent = payload.saved ? '保存しました。' : d ? '状態を取得しました。' : '設定を表示しました。';
} if (payload.kind === 'devices') {
    el('devices').replaceChildren(new Option('選択してください', ''));
    for (const p of payload.players)
        el('devices').add(new Option(p.name + ' (' + p.serial + ')', p.serial));
    el('scan').disabled = false;
    el('message').textContent = payload.players.length + '台を検出。選択して保存してください。';
} if (payload.kind === 'error') {
    el('message').textContent = payload.message;
    el('scan').disabled = false;
    el('refresh').disabled = false;
} }; };
el('operation').onchange = fields;
el('devices').onchange = () => { el('serial').value = el('devices').value; };
el('scan').onclick = () => { el('scan').disabled = true; el('message').textContent = '検出中…'; send({ kind: 'scan', localAddress: el('localAddress').value }); };
el('refresh').onclick = () => { el('refresh').disabled = true; el('message').textContent = '読み取り中…'; send({ kind: 'refresh' }); };
el('save').onclick = () => { const step = Number(el('step').value), value = Number(el('value').value); if (!Number.isInteger(step) || step < 1 || step > 5 || !Number.isInteger(value) || value < -5 || value > 5) {
    el('message').textContent = '操作幅1〜5、EQ値-5〜+5の整数を指定してください。';
    return;
} send({ kind: 'save', config: { schemaVersion: 2, serial: el('serial').value, localAddress: el('localAddress').value, writesEnabled: el('enabled').checked }, actionSettings: { operation: el('operation').value, input: el('input').value, step, value, mode: el('mode').value } }); };
fields();
