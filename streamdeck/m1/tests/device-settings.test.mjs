import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DeviceSettingsClient, parseXml } from '../dist/device-settings.mjs';

test('device SOAP reads and tone/audio writes preserve unrelated configuration and reject unknown values', async t => {
  const requests = [];
  const services = {
    ACT: ['GetVolumeLimit', 'GetAudioConfig', 'SetAudioConfig'],
    RenderingControl: ['X_GetBass', 'X_GetTreble', 'X_SetBass', 'X_SetTreble']
  };
  const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const audio = '<AudioConfig><sourceDirect>0</sourceDirect><soundMode>STEREO</soundMode><availableSoundModes>STEREO</availableSoundModes><bassBoost>0</bassBoost><digitalFilter>FILTER_1</digitalFilter><availableDigitalFilter>FILTER_1,FILTER_2</availableDigitalFilter><lowpass>80</lowpass></AudioConfig>';
  const server = http.createServer(async (request, response) => {
    response.setHeader('Content-Type', 'text/xml');
    if (request.url === '/description') return response.end(`<root><device><modelName>Marantz MODEL M1</modelName><serialNumber>SYNTHETIC-M1</serialNumber><serviceList>${Object.entries(services).map(([name]) => `<service><serviceType>urn:schemas-denon-com:service:${name}:1</serviceType><SCPDURL>/${name}.xml</SCPDURL><controlURL>/${name}</controlURL></service>`).join('')}</serviceList></device></root>`);
    const name = request.url.slice(1).replace('.xml', '');
    if (request.method === 'GET') return response.end(`<scpd><actionList>${services[name].map(action => `<action><name>${action}</name></action>`).join('')}</actionList></scpd>`);
    let body = ''; for await (const chunk of request) body += chunk;
    const action = request.headers.soapaction.split('#')[1].replaceAll('"', '');
    requests.push({ action, body });
    const fields = { GetVolumeLimit: '<VolumeLimit>50</VolumeLimit>', X_GetBass: '<CurrentBass>5</CurrentBass>', X_GetTreble: '<CurrentTreble>6</CurrentTreble>', GetAudioConfig: `<AudioConfig>${escape(audio)}</AudioConfig>` };
    response.end(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="urn:test">${fields[action] || ''}</u:${action}Response></s:Body></s:Envelope>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const location = new URL(`http://127.0.0.1:${server.address().port}/description`);
  const client = await new DeviceSettingsClient(location, 'SYNTHETIC-M1').connect();
  const state = await client.read();
  assert.equal(state.volumeLimit, 50); assert.equal(state.bass, 0); assert.equal(state.treble, 1);
  assert.deepEqual(state.digitalFilters, ['FILTER_1', 'FILTER_2']); assert.deepEqual(state.errors, []);
  assert.equal(requests.some(request => request.action.startsWith('Set') || request.action.startsWith('X_Set')), false);
  let verified = 0;
  await client.set('bass', 2, () => verified++);
  assert.ok(requests.find(request => request.action === 'X_SetBass').body.includes('<DesiredBass>7</DesiredBass>'));
  await client.set('direct', true, () => verified++);
  const update = requests.find(request => request.action === 'SetAudioConfig').body;
  assert.ok(update.includes('&lt;sourceDirect&gt;1&lt;/sourceDirect&gt;'));
  assert.ok(update.includes('&lt;lowpass&gt;80&lt;/lowpass&gt;'));
  assert.equal(verified, 2);
  await assert.rejects(client.set('bass', 6, () => {}));
  await assert.rejects(client.set('soundMode', 'UNADVERTISED', () => {}));
  await assert.rejects(client.set('volumeLimit', 20, () => {}));
  await assert.rejects(new DeviceSettingsClient(location, 'OTHER-SYNTHETIC').connect());
  assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY y "value">]><x>&y;</x>'));
});
