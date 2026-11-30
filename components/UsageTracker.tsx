// components/UsageTracker.tsx
// Tracks foreground time per day -> AsyncStorage (same keys Settings reads)
// and shows a full-screen "limit reached" popup when the daily limit is hit.

import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  AppStateStatus,
  BackHandler,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';

const USAGE_KEY = (uid: string) => `airalance-usage:${uid}`;
const USAGE_LIMIT_KEY = (uid: string) => `airalance-timelimit:${uid}`;

const TICK_MS = 5000;
const MAX_GAP_MS = 15000; // gap bada ho to (app freeze/suspend) count na karo
const SNOOZE_MS = 15 * 60 * 1000;
const KEEP_DAYS = 60;

function localDateKey(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function UsageTracker() {
  const [userId, setUserId] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [limitMin, setLimitMin] = useState(0);

  const appState = useRef<AppStateStatus>(AppState.currentState);
  const lastTick = useRef<number>(Date.now());
  const snoozeUntil = useRef<number>(0);
  const busy = useRef(false);

  // ---- current user ----
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) setUserId(data.session?.user?.id ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (!mounted) return;
      setUserId(session?.user?.id ?? null);
      if (!session) setBlocked(false);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // ---- AppState ----
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') lastTick.current = Date.now(); // background time count nahi hoga
      appState.current = next;
    });
    return () => sub.remove();
  }, []);

  // ---- tick loop ----
  useEffect(() => {
    if (!userId) return;
    lastTick.current = Date.now();

    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const now = Date.now();
        const delta = now - lastTick.current;
        lastTick.current = now;

        const [raw, limRaw] = await Promise.all([
          AsyncStorage.getItem(USAGE_KEY(userId)),
          AsyncStorage.getItem(USAGE_LIMIT_KEY(userId)),
        ]);
        let data: Record<string, number> = {};
        try {
          data = raw ? JSON.parse(raw) : {};
        } catch {
          data = {};
        }

        const todayKey = localDateKey(new Date());

        if (appState.current === 'active' && delta > 0 && delta <= MAX_GAP_MS) {
          data[todayKey] = (data[todayKey] ?? 0) + delta / 1000;

          // purane din hatao
          const cutoff = new Date();
          cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
          const cutoffKey = localDateKey(cutoff);
          for (const k of Object.keys(data)) {
            if (k < cutoffKey) delete data[k];
          }
          await AsyncStorage.setItem(USAGE_KEY(userId), JSON.stringify(data));
        }

        // ---- limit check ----
        const n = limRaw ? Number(limRaw) : NaN;
        const lim = Number.isFinite(n) && n > 0 ? n : 0;
        setLimitMin(lim);

        if (lim > 0 && appState.current === 'active') {
          const used = data[todayKey] ?? 0;
          if (used >= lim * 60 && Date.now() >= snoozeUntil.current) {
            setBlocked(true);
          }
        } else if (lim === 0) {
          setBlocked(false);
        }
      } catch {
        // ignore
      } finally {
        busy.current = false;
      }
    };

    tick();
    const t = setInterval(tick, TICK_MS);
    return () => clearInterval(t);
  }, [userId]);

  function snooze() {
    snoozeUntil.current = Date.now() + SNOOZE_MS;
    setBlocked(false);
  }

  function exitApp() {
    if (Platform.OS === 'android') BackHandler.exitApp();
    else snooze();
  }

  if (!userId) return null;

  const h = Math.floor(limitMin / 60);
  const m = limitMin % 60;
  const limitLabel = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;

  return (
    <Modal
      visible={blocked}
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={s.wrap}>
        <Text style={s.emoji}>⏳</Text>
        <Text style={s.title}>Daily limit reached</Text>
        <Text style={s.sub}>
          Aapne aaj ka {limitLabel} ka time limit poora kar liya hai. Break lena better rahega.
        </Text>

        <TouchableOpacity style={s.primary} onPress={exitApp} activeOpacity={0.85}>
          <Text style={s.primaryText}>{Platform.OS === 'android' ? 'Close app' : 'OK'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={s.secondary} onPress={snooze} activeOpacity={0.7}>
          <Text style={s.secondaryText}>Continue for 15 more minutes</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emoji: { fontSize: 56, marginBottom: 16 },
  title: { color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 10 },
  sub: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 32,
  },
  primary: {
    backgroundColor: '#7C5CFF',
    paddingVertical: 14,
    paddingHorizontal: 40,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
  },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  secondary: { marginTop: 16, padding: 10 },
  secondaryText: { color: 'rgba(255,255,255,0.55)', fontSize: 13 },
});
