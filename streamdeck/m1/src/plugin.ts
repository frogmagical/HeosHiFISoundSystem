import streamDeck, { action, SingletonAction, type DialRotateEvent, type DialUpEvent, type WillAppearEvent, type SendToPluginEvent, type PropertyInspectorDidAppearEvent } from '@elgato/streamdeck';
import { M1Controller, defaults, feedback, normalize, scan, failureCode, type Config } from './core.js';

let config: Config = { ...defaults };
let controller: M1Controller | undefined;
let configuration = Promise.resolve();

function logFailure(context: string, error: unknown) {
  streamDeck.logger.warn(`HEOS ${context}`, { code: failureCode(error) });
}

function configure(value: unknown) {
  const next = normalize(value);
  const original = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const migrating = original.schemaVersion !== 2 || Object.hasOwn(original, 'maximumVolume');
  configuration = configuration.then(async () => {
    if (JSON.stringify(next) === JSON.stringify(config) && controller && !migrating) return;
    const previous = controller;
    controller = undefined;
    await previous?.stop();
    config = next;
    if (migrating) {
      // Persist removal of the old cap, with controls disabled; never send a device setting.
      await streamDeck.settings.setGlobalSettings(config);
    }
    if (config.serial) {
      controller = new M1Controller(config);
      controller.on('diagnostic', entry => {
        if (['connection', 'backoff'].includes(entry.event)) streamDeck.logger.info('HEOS', entry);
        else streamDeck.logger.warn('HEOS', entry);
      });
      controller.on('state', () => { void volume.render(); });
      void controller.start().catch(error => {
        streamDeck.logger.error('HEOS observer stopped unexpectedly', { code: failureCode(error) });
        void controller?.stop();
      });
    }
    await volume.render();
  }).catch(error => { logFailure('configuration_rejected', error); });
  return configuration;
}

@action({ UUID: 'com.frogmagical.heosm1.volume' })
class VolumeAction extends SingletonAction {
  private rendering = Promise.resolve();
  private renderPending = false;
  render() {
    if (this.renderPending) return this.rendering;
    this.renderPending = true;
    this.rendering = this.rendering.then(async () => {
      this.renderPending = false;
      const values = feedback(controller?.snapshot(), config);
      for (const instance of this.actions) if (instance.isDial()) {
        try { await instance.setFeedback(values); } catch (error) { logFailure('feedback_failed', error); }
      }
    }).catch(error => { this.renderPending = false; logFailure('render_failed', error); });
    return this.rendering;
  }
  override async onWillAppear(ev: WillAppearEvent) {
    // Immediately erase stale host feedback before asynchronous settings/discovery.
    if (ev.action.isDial()) await ev.action.setFeedback(feedback(undefined, config));
    await configuration;
    await this.render();
  }
  override async onDialRotate(ev: DialRotateEvent) {
    if (!controller?.rotate(ev.payload.ticks)) await ev.action.showAlert();
  }
  override async onDialUp(ev: DialUpEvent) {
    if (!await controller?.toggleMute()) await ev.action.showAlert();
  }
  override async onPropertyInspectorDidAppear(_ev: PropertyInspectorDidAppearEvent) {
    await streamDeck.ui.sendToPropertyInspector({ kind: 'config', config });
  }
  override async onSendToPlugin(ev: SendToPluginEvent<import('@elgato/utils').JsonValue, import('@elgato/utils').JsonObject>) {
    const message = ev.payload as { kind?: unknown; config?: unknown; localAddress?: unknown } | null;
    try {
      if (message?.kind === 'load') await streamDeck.ui.sendToPropertyInspector({ kind: 'config', config });
      if (message?.kind === 'scan') {
        const players = await scan(typeof message.localAddress === 'string' ? message.localAddress : '');
        await streamDeck.ui.sendToPropertyInspector({ kind: 'devices', players: players.map(p => ({ serial: p.serial, name: p.name || 'MODEL M1' })) });
      }
      if (message?.kind === 'save') {
        await configure(message.config);
        await streamDeck.settings.setGlobalSettings(config);
        await streamDeck.ui.sendToPropertyInspector({ kind: 'config', config, saved: true });
      }
    } catch (error) {
      logFailure('inspector_request_failed', error);
      await streamDeck.ui.sendToPropertyInspector({ kind: 'error', message: '検出・保存に失敗しました。設定とLAN接続を確認してください。' });
    }
  }
}

const volume = new VolumeAction();
function fatal(context: string, error: unknown) {
  try { streamDeck.logger.error(`HEOS ${context}`, { code: failureCode(error) }); } catch { /* Stop even when logging fails. */ }
  void (async () => { try { await controller?.stop(); } finally { process.exit(1); } })();
}
process.on('unhandledRejection', error => fatal('unhandled_rejection', error));
process.on('uncaughtException', error => fatal('uncaught_exception', error));
streamDeck.logger.info('HEOS M1 diagnostics active');
streamDeck.actions.registerAction(volume);
streamDeck.settings.onDidReceiveGlobalSettings(ev => { void configure(ev.settings); });
await streamDeck.connect();
await configure(await streamDeck.settings.getGlobalSettings());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void (async () => { await controller?.stop(); process.exit(0); })(); });
