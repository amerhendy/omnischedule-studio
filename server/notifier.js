/**
 * Desktop notifier: ticks the store on an interval and pushes every due post to
 * the browser (SSE) and to the console. This is the "notification simulator"
 * running for real; the same store method is used by the UI simulator with a
 * shifted clock, so both paths are identical.
 */
export class DesktopNotifier {
  constructor({ store, graceMinutes = 60, onEvent = () => {} }) {
    this.store = store;
    this.graceMinutes = graceMinutes;
    this.onEvent = onEvent;
    this.timer = null;
    this.recent = [];
  }

  async tick(now = new Date(), { announce = true } = {}) {
    const result = await this.store.tick({ now, graceMinutes: this.graceMinutes, source: 'desktop-tick' });
    if (result.notifications?.length) {
      this.recent = [...result.notifications.map((n) => ({ ...n, fired_at: new Date(now).toISOString() })), ...this.recent].slice(0, 50);
      for (const item of result.notifications) {
        if (announce) {
          const when = item.late ? 'فات موعده' : `بعد ${item.minutes_until_scheduled} دقيقة`;
          console.log(`[إشعار] ${item.post_id} (${item.platform}) - ${when} - ${item.scheduled_at_iso}`);
        }
      }
      this.onEvent({ type: 'notifications', at: new Date(now).toISOString(), items: result.notifications });
    }
    if (result.revived?.length) this.onEvent({ type: 'revived', at: new Date(now).toISOString(), items: result.revived });
    if (result.overdue?.length) this.onEvent({ type: 'overdue', at: new Date(now).toISOString(), items: result.overdue });
    return result;
  }

  start(intervalSeconds = 20) {
    this.stop();
    const ms = Math.max(5, Number(intervalSeconds) || 20) * 1000;
    this.timer = setInterval(() => {
      this.tick().catch((error) => console.error('[notifier]', error.message));
    }, ms);
    if (this.timer.unref) this.timer.unref();
    this.tick().catch(() => {});
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
