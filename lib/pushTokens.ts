// lib/pushTokens.ts
// Push tokens belong to a device, but are stored on the user profile.
// On logout they must be cleared, otherwise the next person who signs in
// on this phone keeps receiving the previous account's message/call pushes
// (and the previous account appears reachable when it is not).
import { supabase } from './supabase';

export async function clearPushTokens(userId: string | null | undefined) {
  if (!userId) return;
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ expo_push_token: null, fcm_token: null })
      .eq('id', userId);
    if (error) console.warn('[push] Clearing tokens on logout failed:', error.message);
  } catch (err) {
    console.warn('[push] Clearing tokens on logout failed:', err);
  }
}
