import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { subscribeToPush, updatePushPreferences } from './notificationService';
import { useNotificationStore } from '../stores/notificationStore';
import { usePrayerStore } from '../stores/prayerStore';

export async function renewNotifications() {
    const prefs = useNotificationStore.getState();
    if (!prefs.enabled) return 'Les rappels sont désactivés dans Quran Coach.';
    if (Capacitor.isNativePlatform()) {
        if ((await LocalNotifications.checkPermissions()).display !== 'granted') return 'Autorisez les notifications dans les réglages du téléphone.';
        const daily = [
            { id: 2000, enabled: prefs.hadithEnabled, hour: 8, title: 'Hadith du jour', body: 'Retrouvez le hadith du jour dans Quran Coach.' },
            { id: 2001, enabled: prefs.challengeEnabled, hour: 12, title: 'Défi quotidien', body: 'Votre défi du jour vous attend.' },
        ];
        for (const { enabled, hour, ...entry } of daily) {
            if (enabled) await LocalNotifications.schedule({ notifications: [{ ...entry, schedule: { on: { hour, minute: 0 }, repeats: true } }] });
            else await LocalNotifications.cancel({ notifications: [{ id: entry.id }] });
        }
        const updated = await updatePushPreferences({});
        const pending = await LocalNotifications.getPending();
        const prayers = pending.notifications.filter(n=>n.id>=1000&&n.id<2000).length;
        return `${prayers} rappels de prière programmés. Hadith ${prefs.hadithEnabled?'activé':'désactivé'}, défi ${prefs.challengeEnabled?'activé':'désactivé'}.${updated?'':' Vérifiez la position et les horaires de prière.'}`;
    } else if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator && 'PushManager' in window) {
        await subscribeToPush({ ...prefs, prayerSettings: usePrayerStore.getState().settings });
        return 'Abonnement push de cet appareil enregistré sur le serveur.';
    }
    return 'Notifications web indisponibles ou non autorisées sur cet appareil.';
}

export function startNotificationRenewal() {
    let queue = Promise.resolve();
    let active = true;
    const refresh = () => {
        if (document.hidden || !useNotificationStore.getState().enabled) return;
        queue = queue.then(() => active ? renewNotifications().then(()=>{}) : undefined).catch(() => console.warn('[Rappels] Renouvellement indisponible.'));
    };
    const stop = useNotificationStore.subscribe((next, prev) => {
        if (next.enabled !== prev.enabled || next.hadithEnabled !== prev.hadithEnabled || next.challengeEnabled !== prev.challengeEnabled) refresh();
    });
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    const timer = window.setInterval(refresh, 6 * 3600_000);
    return () => { active = false; stop(); clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('online', refresh); };
}
