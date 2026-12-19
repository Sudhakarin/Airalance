import { Platform } from 'react-native';
import {
  getMessaging,
  getToken,
  onMessage,
  onTokenRefresh,
  getInitialNotification,
  registerDeviceForRemoteMessages,
  onNotificationOpenedApp as onNotificationOpenedAppFB
} from '@react-native-firebase/messaging';

let messagingInstance: any = null;

if (Platform.OS !== 'web') {
  try {
    messagingInstance = getMessaging();
  } catch (err) {
    console.warn('[fcm] Failed to initialize messaging:', err);
  }
}

// Background handler is in index.js
export function registerBackgroundHandler(_onIncomingCall: (data: any) => void) {
  console.log('[fcm] registerBackgroundHandler called (no-op, using index.js)');
}

// Token
export async function getFcmToken(): Promise<string | null> {
  if (!messagingInstance) return null;
  try {
    // iOS: FCM cannot mint a token until the device is registered with APNs.
    // Without this, getToken() fails ("APNS token not set") and the profile
    // never gets an fcm_token, so no call/message push can reach the phone.
    if (Platform.OS === 'ios') {
      await registerDeviceForRemoteMessages(messagingInstance);
    }
    return await getToken(messagingInstance);
  } catch (err) {
    console.warn('[fcm] getToken failed:', err);
    return null;
  }
}

export function onFcmTokenRefresh(cb: (token: string) => void) {
  if (!messagingInstance) return () => {};
  return onTokenRefresh(messagingInstance, cb);
}

// Foreground handlers
export function onForegroundMessage(cb: (data: any) => void) {
  if (!messagingInstance) return () => {};
  return onMessage(messagingInstance, async (remoteMessage: any) => {
    // Merge the notification block in: foreground FCM messages are not shown
    // by the OS, so the app needs title/body to display them itself.
    cb({
      ...(remoteMessage?.data || {}),
      title: remoteMessage?.data?.title || remoteMessage?.notification?.title,
      body: remoteMessage?.data?.body || remoteMessage?.notification?.body,
    });
  });
}

// Returns an unsubscribe function (previously leaked the listener)
export function onNotificationOpenedApp(cb: (data: any) => void) {
  if (!messagingInstance) return () => {};

  getInitialNotification(messagingInstance)
    .then((remoteMessage: any) => {
      if (remoteMessage?.data) cb(remoteMessage.data);
    })
    .catch(() => {});

  const unsub = onNotificationOpenedAppFB(
    messagingInstance,
    (remoteMessage: any) => {
      if (remoteMessage?.data) cb(remoteMessage.data);
    }
  );

  return () => {
    try {
      if (typeof unsub === 'function') unsub();
    } catch {}
  };
}

export { messagingInstance as messaging };
