/**
 * Local notification adapter.
 *  - Native (Capacitor): @capacitor/local-notifications, loaded lazily so the
 *    web build works even when the plugin is not installed.
 *  - Web: the Notification API, through the service worker when available.
 *  - Node / no permission: console + the in-app feed (always shown anyway).
 */
import { numericId } from './util.js';

export function createNotifier({ onEvent = () => {} } = {}) {
  const isNative = typeof globalThis !== 'undefined' && globalThis.Capacitor?.isNativePlatform?.() === true;

  const api = {
    kind: isNative ? 'capacitor' : (typeof Notification !== 'undefined' ? 'web' : 'console'),
    permission: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',

    async requestPermission() {
      if (isNative) {
        try {
          const { LocalNotifications } = await import('@capacitor/local-notifications');
          const res = await LocalNotifications.requestPermissions();
          api.permission = res.display;
          return res.display;
        } catch (error) {
          onEvent({ type: 'error', message: `تعذر طلب صلاحية الإشعارات: ${error.message}` });
          return 'denied';
        }
      }
      if (typeof Notification === 'undefined') return 'unsupported';
      const res = await Notification.requestPermission();
      api.permission = res;
      return res;
    },

    /** Show one notification per due post, right now. */
    async notify(items) {
      const shown = [];
      for (const item of items) {
        const title = `${platformLabel(item.platform)} · ${item.title || item.post_id}`;
        const body = item.late
          ? `فات موعد النشر (${item.scheduled_at_iso}). راجع المنشور الآن.`
          : `بعد ${item.minutes_until_scheduled} دقيقة · ${item.scheduled_at_iso}`;
        try {
          if (isNative) {
            const { LocalNotifications } = await import('@capacitor/local-notifications');
            await LocalNotifications.schedule({
              notifications: [{ id: numericId(item.post_id), title, body, extra: { post_id: item.post_id } }],
            });
          } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            const reg = await navigator.serviceWorker?.getRegistration?.();
            if (reg?.showNotification) await reg.showNotification(title, { body, tag: item.post_id, data: { post_id: item.post_id } });
            else new Notification(title, { body, tag: item.post_id, data: { post_id: item.post_id } });
          } else {
            console.log(`[إشعار] ${title} - ${body}`);
          }
          shown.push(item.post_id);
          onEvent({ type: 'shown', post_id: item.post_id, channel: api.kind });
        } catch (error) {
          onEvent({ type: 'error', message: `تعذر عرض إشعار ${item.post_id}: ${error.message}` });
        }
      }
      return shown;
    },

    /**
     * Native only: pre-schedule every pending notification so Android can fire it
     * even when the WebView is closed. Safe no-op on the web.
     */
    async scheduleAhead(posts, { now = new Date() } = {}) {
      if (!isNative) return { scheduled: 0, reason: 'not-native' };
      try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        const pending = await LocalNotifications.getPending();
        if (pending.notifications?.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
        const notifications = posts
          .filter((p) => p.status === 'pending' || p.status === 'snoozed')
          .map((p) => {
            const at = new Date(p.scheduled_at_iso).getTime() - (p.notify_before_min ?? 5) * 60000;
            if (at <= new Date(now).getTime()) return null;
            return {
              id: numericId(p.post_id),
              title: `${platformLabel(p.platform)} · ${p.title || p.post_id}`,
              body: `موعد النشر ${p.scheduled_at_iso}`,
              schedule: { at: new Date(at), allowWhileIdle: true },
              extra: { post_id: p.post_id },
            };
          })
          .filter(Boolean);
        if (notifications.length) await LocalNotifications.schedule({ notifications });
        return { scheduled: notifications.length };
      } catch (error) {
        return { scheduled: 0, error: error.message };
      }
    },
  };

  return api;
}

export function platformLabel(platform) {
  return ({ facebook: 'فيسبوك', whatsapp: 'واتساب', x: 'إكس', blogger: 'بلوجر', linkedin: 'لينكدإن', pinterest: 'بينترست' })[platform] ?? platform;
}
