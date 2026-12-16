/* Stream Deck property-inspector WebSocket; no external web resources. */
let socket, context, actionId;
const el = id => document.getElementById(id);
function send(payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: 'sendToPlugin', action: actionId, context, payload }));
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
      el('maximum').value = payload.config.maximumVolume ?? '';
      el('enabled').checked = payload.config.writesEnabled;
      el('localAddress').value = payload.config.localAddress;
      if (payload.saved) el('message').textContent = '保存しました。機器の状態を確認しています。';
    }
    if (payload.kind === 'devices') {
      el('devices').replaceChildren(new Option('選択してください', ''));
      for (const p of payload.players) el('devices').add(new Option(`${p.name} (${p.serial})`, p.serial));
      el('message').textContent = `${payload.players.length}台のM1を検出しました。選択後に保存してください。`;
      el('scan').disabled = false;
    }
    if (payload.kind === 'error') { el('message').textContent = payload.message; el('scan').disabled = false; }
  };
};
el('devices').onchange = () => { el('serial').value = el('devices').value; };
el('scan').onclick = () => { el('scan').disabled = true; el('message').textContent = '検出中…'; send({ kind: 'scan', localAddress: el('localAddress').value }); };
el('save').onclick = () => {
  const raw = el('maximum').value;
  const maximumVolume = raw === '' ? null : Number(raw);
  if (maximumVolume !== null && (!Number.isInteger(maximumVolume) || maximumVolume < 0 || maximumVolume > 100)) { el('message').textContent = '最大音量を0〜100の整数で指定してください。'; return; }
  send({ kind: 'save', config: { serial: el('serial').value, localAddress: el('localAddress').value, maximumVolume, writesEnabled: el('enabled').checked } });
};
