// app/(tabs)/profile.tsx
// My profile — offline auth + network auto-reload + SQLite wipe on logout
// ✅ invalidateUserIdCache on logout
// ✅ FIX: delayed skeleton (250ms) — kills cache-hit flash jump
// ✅ FIX: skeleton card rows now match real (5 infoRows), padding matched
// ✅ FIX: Removed Cache TTL — shows cached profile instantly on cold start
// ✅ FIX: Realtime listener added for statuses and follows
// ✅ FIX: realtime ab sach me subscribe hota hai (myId state), drafts overwrite nahi hote,
//         optimistic follow, stale list race fix, error/retry state, notif permission refresh

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  Modal,
  FlatList,
  Platform,
  Pressable,
  AppState,
  Keyboard,
  InteractionManager,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import * as ImageManipulator from 'expo-image-manipulator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  COLORS,
  FONTS,
  RADII,
  SPACING,
  GRADIENTS,
  CONSTANTS,
  VERIFIED_USERNAMES,
} from '../../constants/theme';
import { supabase } from '../../lib/supabase';
import {
  getCurrentUserId,
  getCurrentSession,
  invalidateUserIdCache,
} from '../../lib/auth';
import { subscribeNetwork, isOnline } from '../../lib/network';
import { dbWipeAll } from '../../lib/db';
import { clearPushTokens } from '../../lib/pushTokens';
import Avatar from '../../components/Avatar';
import VerifiedBadge from '../../components/VerifiedBadge';
import StatusRing from '../../components/StatusRing';
import ManualCropModal from '../../components/ManualCropModal';
import {
  hapticLight,
  hapticMedium,
  hapticSuccess,
  hapticError,
} from '../../lib/haptics';

type Profile = {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  avatar_url: string | null;
  bio: string | null;
  bio_link: string | null;
  verified: boolean | null;
  status_total?: number | null;
};

type ListTab = 'followers' | 'following';

type CustomDialog = {
  icon: any;
  iconColor: string;
  iconBg: string;
  title: string;
  message: string;
  primaryLabel: string;
  secondaryLabel?: string;
  danger?: boolean;
  onPrimary: () => void;
  onSecondary?: () => void;
};

const AVATAR_PREVIEW_SIZE = 240;

function profileCacheKey(uid: string) {
  return `airalance:profile:me:${uid}`;
}

type ProfileCachePayload = {
  t: number;
  profile: Profile;
  followersCount: number;
  followingCount: number;
  statusCount: number;
  activeStatusCount: number;
  followingIds: string[];
};

async function readProfileCache(uid: string): Promise<ProfileCachePayload | null> {
  try {
    const raw = await AsyncStorage.getItem(profileCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProfileCachePayload;
    if (!parsed?.profile) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeProfileCache(
  uid: string,
  payload: Omit<ProfileCachePayload, 't'>
) {
  try {
    await AsyncStorage.setItem(
      profileCacheKey(uid),
      JSON.stringify({ t: Date.now(), ...payload })
    );
  } catch {}
}

function formatCount(n: number): string {
  if (n < 1000) return String(n);
  const trim = (v: number) =>
    (v < 10 ? Math.round(v * 10) / 10 : Math.round(v))
      .toString()
      .replace(/\.0$/, '');
  if (n < 1_000_000) {
    const k = trim(n / 1000);
    if (k === '1000') return '1M';
    return `${k}K`;
  }
  return `${trim(n / 1_000_000)}M`;
}

function SkeletonBlock({
  width,
  height,
  borderRadius = 6,
  style,
}: {
  width: number | string;
  height: number;
  borderRadius?: number;
  style?: any;
}) {
  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: 'rgba(255,255,255,0.08)',
        },
        style,
      ]}
    />
  );
}

function ProfileSkeleton() {
  return (
    <View style={styles.skeletonContainer}>
      <View style={styles.skeletonTopSection}>
        <SkeletonBlock width={80} height={80} borderRadius={40} />
        <View style={styles.skeletonRightCol}>
          <SkeletonBlock
            width="60%"
            height={20}
            borderRadius={6}
            style={{ marginBottom: 10 }}
          />
          <View style={styles.skeletonStatsGrid}>
            {[1, 2, 3].map((i) => (
              <View key={i} style={styles.skeletonStatItem}>
                <SkeletonBlock width={30} height={18} borderRadius={4} />
                <SkeletonBlock
                  width={50}
                  height={12}
                  borderRadius={4}
                  style={{ marginTop: 4 }}
                />
              </View>
            ))}
          </View>
        </View>
      </View>

      <View style={styles.skeletonBioBlock}>
        <SkeletonBlock width="30%" height={16} borderRadius={4} />
        <SkeletonBlock
          width="80%"
          height={14}
          borderRadius={4}
          style={{ marginTop: 10 }}
        />
        <SkeletonBlock
          width="60%"
          height={14}
          borderRadius={4}
          style={{ marginTop: 6 }}
        />
      </View>

      <View style={styles.skeletonCard}>
        {[1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={styles.skeletonRow}>
            <SkeletonBlock width={80} height={14} borderRadius={4} />
            <SkeletonBlock width={120} height={14} borderRadius={4} />
          </View>
        ))}
      </View>

      <View style={styles.skeletonCard}>
        <View style={styles.skeletonRow}>
          <SkeletonBlock width={60} height={14} borderRadius={4} />
          <SkeletonBlock width={40} height={10} borderRadius={4} />
        </View>
        <SkeletonBlock
          width="100%"
          height={70}
          borderRadius={8}
          style={{ marginHorizontal: 18, marginBottom: 12 }}
        />
      </View>

      <SkeletonBlock
        width="100%"
        height={48}
        borderRadius={24}
        style={{ marginTop: 10 }}
      />
    </View>
  );
}

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState('');
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  const [statusCount, setStatusCount] = useState<number | null>(null);
  const [activeStatusCount, setActiveStatusCount] = useState<number>(0);
  const [nameDraft, setNameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [notifPermission, setNotifPermission] = useState<string>('undetermined');
  const [myId, setMyId] = useState<string | null>(null);

  const [online, setOnline] = useState(isOnline());
  const [showSkeleton, setShowSkeleton] = useState(false);

  const [listTab, setListTab] = useState<ListTab | null>(null);
  const [listUsers, setListUsers] = useState<Profile[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [myFollowingIds, setMyFollowingIds] = useState<Set<string>>(new Set());
  const [followsMeIds, setFollowsMeIds] = useState<Set<string>>(new Set());
  const [toggleLoadingId, setToggleLoadingId] = useState<string | null>(null);

  const [dialog, setDialog] = useState<CustomDialog | null>(null);

  const [avatarMenu, setAvatarMenu] = useState(false);
  const [cropAsset, setCropAsset] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);

  const cacheShownRef = useRef(false);
  const myIdRef = useRef<string | null>(null);
  const profileLoadedRef = useRef(false);
  const profileRef = useRef<Profile | null>(null);
  const inflightRef = useRef(false);
  const queuedRef = useRef(false);
  const lastLoadRef = useRef(0);
  const listReqRef = useRef(0);
  const followBusyRef = useRef<Set<string>>(new Set());
  const lastDialogRef = useRef<CustomDialog | null>(null);
  const loadProfileRef = useRef<() => Promise<void>>(async () => {});

  const isVerified = (p: Profile | null) =>
    !!p &&
    (!!p.verified ||
      (VERIFIED_USERNAMES as readonly string[]).includes(
        p.username?.toLowerCase() ?? ''
      ));

  useEffect(() => {
    setOnline(isOnline());
    const unsub = subscribeNetwork(setOnline);
    return unsub;
  }, []);

  useEffect(() => {
    if (profile) {
      setShowSkeleton(false);
      return;
    }
    const t = setTimeout(() => setShowSkeleton(true), 250);
    return () => clearTimeout(t);
  }, [profile, loading]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  // Cache + session ek saath (parallel) — cold start par profile jaldi dikhe
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const uid = await getCurrentUserId();
      if (!uid || cancelled) return;
      myIdRef.current = uid;
      setMyId(uid);

      const [session, cache] = await Promise.all([
        Promise.resolve(getCurrentSession()).catch(() => null),
        cacheShownRef.current ? Promise.resolve(null) : readProfileCache(uid),
      ]);
      if (cancelled) return;
      if (session?.user?.email) setEmail(session.user.email);

      // fresh data pehle aa chuka ho to purana cache upar se overwrite na kare
      if (cache && !profileLoadedRef.current) {
        setProfile(cache.profile);
        setNameDraft(cache.profile.display_name ?? '');
        setBioDraft(cache.profile.bio ?? '');
        setFollowersCount(cache.followersCount);
        setFollowingCount(cache.followingCount);
        setStatusCount(cache.statusCount);
        setActiveStatusCount(cache.activeStatusCount ?? 0);
        setMyFollowingIds(new Set(cache.followingIds ?? []));
        setLoading(false);
      }
      cacheShownRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Notification permission: mount par + settings se wapas aane par refresh
  const refreshNotifPermission = useCallback(async () => {
    if (Platform.OS === 'web') return;
    try {
      const { status } = await Notifications.getPermissionsAsync();
      setNotifPermission(status);
    } catch {}
  }, []);

  useEffect(() => {
    refreshNotifPermission();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') refreshNotifPermission();
    });
    return () => sub.remove();
  }, [refreshNotifPermission]);

  const loadProfile = useCallback(async () => {
    // ek time par ek hi load; beech me aaye requests ek baar baad me chalenge
    if (inflightRef.current) {
      queuedRef.current = true;
      return;
    }
    inflightRef.current = true;
    lastLoadRef.current = Date.now();
    try {
      const uid = await getCurrentUserId();
      if (!uid) return;
      myIdRef.current = uid;
      setMyId(uid);

      if (!isOnline()) return;

      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', uid)
        .single();

      if (error) throw error;
      const p = data as Profile;

      // user ne typing ki hai to realtime reload uska draft na mitaye
      const prev = profileRef.current;
      profileLoadedRef.current = true;
      setProfile(p);
      setNameDraft((d) =>
        d === (prev?.display_name ?? '') ? p.display_name ?? '' : d
      );
      setBioDraft((d) => (d === (prev?.bio ?? '') ? p.bio ?? '' : d));

      const [f1, f2, totalStatusRes, activeStatusRes, followingRes] =
        await Promise.all([
          supabase
            .from('follows')
            .select('follower_id', { count: 'exact', head: true })
            .eq('followed_id', uid),
          supabase
            .from('follows')
            .select('followed_id', { count: 'exact', head: true })
            .eq('follower_id', uid),
          supabase
            .from('statuses')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', uid),
          supabase
            .from('statuses')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', uid)
            .gt('expires_at', new Date().toISOString()),
          supabase
            .from('follows')
            .select('followed_id')
            .eq('follower_id', uid),
        ]);

      // koi query fail hui to counts 0 na ho jayein (aur cache me na likhe jayein)
      const failed = [f1, f2, totalStatusRes, activeStatusRes, followingRes].find(
        (r) => r.error
      );
      if (failed?.error) throw failed.error;

      const followers = f1.count ?? 0;
      const following = f2.count ?? 0;
      const totalCount = totalStatusRes.count ?? 0;
      const liveCount = activeStatusRes.count ?? 0;

      const totalFromProfile = (p as any)?.status_total;
      const finalStatus =
        typeof totalFromProfile === 'number'
          ? Math.max(totalFromProfile, totalCount)
          : totalCount;

      setFollowersCount(followers);
      setFollowingCount(following);
      setStatusCount(finalStatus);
      setActiveStatusCount(liveCount);

      const ids = new Set<string>(
        (followingRes.data ?? []).map((r: any) => r.followed_id)
      );
      setMyFollowingIds(ids);

      await writeProfileCache(uid, {
        profile: p,
        followersCount: followers,
        followingCount: following,
        statusCount: finalStatus,
        activeStatusCount: liveCount,
        followingIds: Array.from(ids),
      });
    } catch (err) {
      console.warn('Load profile error:', err);
    } finally {
      inflightRef.current = false;
      setLoading(false);
      if (queuedRef.current) {
        queuedRef.current = false;
        setTimeout(() => loadProfileRef.current(), 0);
      }
    }
  }, []);

  loadProfileRef.current = loadProfile;

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (online && myIdRef.current) {
      if (!focusedRef.current) {
        dirtyRef.current = true;
        return;
      }
      loadProfile();
    }
  }, [online, loadProfile]);

  // Focus tracking (ref => koi re-render nahi). Jab Settings/koi aur screen upar ho,
  // background reloads pause rehte hain taaki navigation animation smooth rahe.
  const focusedRef = useRef(true);
  const dirtyRef = useRef(false);
  const prefetchedRef = useRef(false);

  // Tab par wapas aane par silent refresh (15s se pehle nahi, ya jab events miss hue ho)
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;

      const stale = Date.now() - lastLoadRef.current > 15000;
      if ((stale || dirtyRef.current) && isOnline()) {
        dirtyRef.current = false;
        // transition khatam hone ke baad, taaki slide ke beech heavy re-render na ho
        const h = InteractionManager.runAfterInteractions(() => {
          loadProfileRef.current();
        });
        // Settings ko idle time me pehle se load kar lo => tap par turant khule
        if (!prefetchedRef.current) {
          prefetchedRef.current = true;
          const t = setTimeout(() => {
            try {
              (router as any).prefetch?.('/settings');
            } catch {}
          }, 1200);
          return () => {
            focusedRef.current = false;
            h.cancel();
            clearTimeout(t);
          };
        }
        return () => {
          focusedRef.current = false;
          h.cancel();
        };
      }

      if (!prefetchedRef.current) {
        prefetchedRef.current = true;
        const t = setTimeout(() => {
          try {
            (router as any).prefetch?.('/settings');
          } catch {}
        }, 1200);
        return () => {
          focusedRef.current = false;
          clearTimeout(t);
        };
      }
      return () => {
        focusedRef.current = false;
      };
    }, [router])
  );

  // ============================================================
  // Realtime listener (statuses & follows)
  // FIX: pehle myIdRef.current mount par null hota tha, isliye ye kabhi
  // subscribe hi nahi hota tha. Ab myId state par depend karta hai.
  // Note: Supabase realtime DELETE events par filter support nahi karta,
  // isliye unfollow ka count tab-focus refresh se bhi sync hota hai.
  // ============================================================
  useEffect(() => {
    if (!myId || !online) return;

    let channel: any = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const triggerReload = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        // Settings/dusri screen upar hai => abhi reload nahi, wapas aane par karenge
        if (!focusedRef.current) {
          dirtyRef.current = true;
          return;
        }
        loadProfileRef.current();
      }, 500);
    };

    try {
      channel = supabase
        .channel(`profile-rt-${myId}-${Math.random().toString(36).slice(2, 8)}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'statuses', filter: `user_id=eq.${myId}` },
          triggerReload
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'follows', filter: `followed_id=eq.${myId}` },
          triggerReload
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'follows', filter: `follower_id=eq.${myId}` },
          triggerReload
        )
        .subscribe();
    } catch (err) {
      console.warn('[profile] Realtime setup error:', err);
    }

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch {}
      }
    };
  }, [myId, online]);

  const syncCache = useCallback(
    async (patch: Partial<{
      profile: Profile;
      followersCount: number;
      followingCount: number;
      statusCount: number;
      activeStatusCount: number;
      followingIds: Set<string>;
    }>) => {
      const uid = myIdRef.current;
      if (!uid) return;
      const cached = await readProfileCache(uid);
      const base: ProfileCachePayload =
        cached ?? {
          t: Date.now(),
          profile: profile as Profile,
          followersCount: followersCount ?? 0,
          followingCount: followingCount ?? 0,
          statusCount: statusCount ?? 0,
          activeStatusCount: activeStatusCount ?? 0,
          followingIds: Array.from(myFollowingIds),
        };
      const next = {
        profile: patch.profile ?? base.profile,
        followersCount: patch.followersCount ?? base.followersCount,
        followingCount: patch.followingCount ?? base.followingCount,
        statusCount: patch.statusCount ?? base.statusCount,
        activeStatusCount: patch.activeStatusCount ?? base.activeStatusCount,
        followingIds: patch.followingIds
          ? Array.from(patch.followingIds)
          : base.followingIds,
      };
      await writeProfileCache(uid, next);
    },
    [profile, followersCount, followingCount, statusCount, activeStatusCount, myFollowingIds]
  );

  const loadFollowList = useCallback(
    async (tab: ListTab) => {
      if (!profile) return;
      if (!isOnline()) {
        Alert.alert('Offline', 'Cannot load list while offline.');
        return;
      }

      // tabs jaldi jaldi badlo to purana response naye ko overwrite na kare
      const reqId = ++listReqRef.current;
      const stale = () => reqId !== listReqRef.current;

      setListTab(tab);
      setListUsers([]);
      setListLoading(true);
      try {
        const column = tab === 'followers' ? 'follower_id' : 'followed_id';
        const match = tab === 'followers' ? 'followed_id' : 'follower_id';

        const { data: rows, error: rowsErr } = await supabase
          .from('follows')
          .select(column)
          .eq(match, profile.id);
        if (rowsErr) throw rowsErr;
        if (stale()) return;

        const ids: string[] = (rows ?? []).map((r: any) => r[column]);
        if (tab === 'followers') setFollowersCount(ids.length);
        else setFollowingCount(ids.length);

        if (ids.length === 0) {
          setListUsers([]);
          return;
        }

        const chunks: string[][] = [];
        for (let i = 0; i < ids.length; i += 100) {
          chunks.push(ids.slice(i, i + 100));
        }

        // follow-state aur profiles dono parallel — list ek hi baar me dikhe
        const followStatePromise = (async () => {
          try {
            const [iFollowRes, followMeRes] = await Promise.all([
              Promise.all(
                chunks.map((ch) =>
                  supabase
                    .from('follows')
                    .select('followed_id')
                    .eq('follower_id', profile.id)
                    .in('followed_id', ch)
                )
              ),
              Promise.all(
                chunks.map((ch) =>
                  supabase
                    .from('follows')
                    .select('follower_id')
                    .eq('followed_id', profile.id)
                    .in('follower_id', ch)
                )
              ),
            ]);

            const failed = [...iFollowRes, ...followMeRes].some((r) => r.error);
            if (failed) return;

            const iFollow = new Set<string>();
            iFollowRes.forEach((r) =>
              (r.data ?? []).forEach((x: any) => iFollow.add(x.followed_id))
            );
            const followMe = new Set<string>();
            followMeRes.forEach((r) =>
              (r.data ?? []).forEach((x: any) => followMe.add(x.follower_id))
            );

            setMyFollowingIds((prev) => {
              const next = new Set(prev);
              ids.forEach((id) => next.delete(id));
              iFollow.forEach((id) => next.add(id));
              return next;
            });
            setFollowsMeIds((prev) => {
              const next = new Set(prev);
              ids.forEach((id) => next.delete(id));
              followMe.forEach((id) => next.add(id));
              return next;
            });
          } catch (err) {
            console.warn('Refresh follow state error:', err);
          }
        })();

        // 100-100 ke chunks: bade lists me URL too long na ho
        const profilesPromise = Promise.all(
          chunks.map((ch) =>
            supabase.from('profiles').select('*').in('id', ch)
          )
        );

        const [, profileChunks] = await Promise.all([
          followStatePromise,
          profilesPromise,
        ]);
        if (stale()) return;

        setListUsers(profileChunks.flatMap((r) => (r.data ?? []) as Profile[]));
      } catch (err) {
        console.warn('Load follow list error:', err);
      } finally {
        if (!stale()) setListLoading(false);
      }
    },
    [profile]
  );

  // Optimistic: button turant badalta hai, fail hua to wapas revert
  async function toggleFollowFromList(targetId: string) {
    if (!profile || targetId === profile.id) return;
    if (followBusyRef.current.has(targetId)) return;
    if (!isOnline()) {
      Alert.alert('Offline', 'Cannot follow while offline.');
      return;
    }

    const wasFollowing = myFollowingIds.has(targetId);
    const prevIds = myFollowingIds;
    const prevCount = followingCount;

    const nextIds = new Set(prevIds);
    if (wasFollowing) nextIds.delete(targetId);
    else nextIds.add(targetId);
    const nextCount =
      prevCount === null
        ? null
        : wasFollowing
        ? Math.max(0, prevCount - 1)
        : prevCount + 1;

    followBusyRef.current.add(targetId);
    setToggleLoadingId(targetId);
    setMyFollowingIds(nextIds);
    if (nextCount !== null) setFollowingCount(nextCount);
    hapticLight();

    try {
      if (wasFollowing) {
        const { error } = await supabase
          .from('follows')
          .delete()
          .eq('follower_id', profile.id)
          .eq('followed_id', targetId);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('follows')
          .insert({ follower_id: profile.id, followed_id: targetId });
        // 23505 = pehle se follow kar rakha tha, ye fail nahi hai
        if (error && (error as any).code !== '23505') throw error;

        if (!error) {
          // push ka intezaar nahi — UI block nahi hona chahiye
          Promise.resolve(
            supabase.functions.invoke('send-push', {
              body: {
                userId: targetId,
                title: 'New follower',
                body: `${profile.display_name} started following you`,
                data: { screen: 'profile', userId: profile.id },
              },
            })
          ).catch(() => {});
        }
      }

      await syncCache({
        followingIds: nextIds,
        ...(nextCount !== null ? { followingCount: nextCount } : {}),
      });
    } catch (err) {
      console.warn('Toggle follow error:', err);
      setMyFollowingIds(prevIds);
      if (prevCount !== null) setFollowingCount(prevCount);
      hapticError();
    } finally {
      followBusyRef.current.delete(targetId);
      setToggleLoadingId(null);
    }
  }

  // ============================================================
  // Avatar: preview (Instagram style) + change (pick → crop → upload) + remove
  // ============================================================
  function openAvatarMenu() {
    if (!profile || uploading) return;
    hapticLight();
    setAvatarMenu(true);
  }

  // public url → storage path ("<uid>/avatar-123.jpg"); sirf apne folder ki file
  function avatarStoragePath(url: string | null | undefined): string | null {
    if (!url || !profile) return null;
    const marker = '/avatars/';
    const idx = url.indexOf(marker);
    if (idx === -1) return null;
    const path = decodeURIComponent(
      url.slice(idx + marker.length).split('?')[0]
    );
    return path.startsWith(`${profile.id}/`) ? path : null;
  }

  // Purani file storage se hatao (best-effort, fail ho to ignore)
  async function removeStorageFile(url: string | null | undefined) {
    const path = avatarStoragePath(url);
    if (!path) return;
    try {
      await supabase.storage.from('avatars').remove([path]);
    } catch {}
  }

  // Step 1: gallery se image chuno (editing yahan nahi — crop modal alag hai)
  async function changeAvatar() {
    if (!profile || uploading) return;
    setAvatarMenu(false);
    if (!isOnline()) {
      Alert.alert('Offline', 'Cannot upload avatar while offline.');
      return;
    }

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        'Permission needed',
        'Please allow access to your photos to change your avatar.'
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 1,
    });

    if (result.canceled || !result.assets?.[0]) return;
    const a = result.assets[0];
    // Step 2: crop editor kholo
    setCropAsset({ uri: a.uri, width: a.width, height: a.height });
  }

  // Step 3: crop apply → manipulate → upload
  async function handleCropApply(crop: {
    originX: number;
    originY: number;
    width: number;
    height: number;
  }) {
    const src = cropAsset;
    setCropAsset(null);
    if (!src || !profile) return;

    // rounding se image ke bahar na jaye
    const originX = Math.max(0, Math.min(crop.originX, src.width - 1));
    const originY = Math.max(0, Math.min(crop.originY, src.height - 1));
    const width = Math.max(1, Math.min(crop.width, src.width - originX));
    const height = Math.max(1, Math.min(crop.height, src.height - originY));

    setUploading(true);
    try {
      const actions: ImageManipulator.Action[] = [
        { crop: { originX, originY, width, height } },
      ];
      // avatar ke liye 800px kaafi hai
      if (width > 800) actions.push({ resize: { width: 800 } });

      const out = await ImageManipulator.manipulateAsync(src.uri, actions, {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.JPEG,
      });

      const response = await fetch(out.uri);
      const arrayBuffer = await response.arrayBuffer();
      const path = `${profile.id}/avatar-${Date.now()}.jpg`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, arrayBuffer, {
          contentType: 'image/jpeg',
          upsert: true,
        });
      if (uploadError) throw uploadError;

      const { data: publicUrlData } = supabase.storage
        .from('avatars')
        .getPublicUrl(path);
      const avatarUrl = publicUrlData.publicUrl;

      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: avatarUrl })
        .eq('id', profile.id);
      if (updateError) throw updateError;

      const oldUrl = profile.avatar_url;
      const nextProfile = { ...profile, avatar_url: avatarUrl };
      setProfile(nextProfile);
      await syncCache({ profile: nextProfile });
      hapticSuccess();
      removeStorageFile(oldUrl);
    } catch (err: any) {
      console.warn('Avatar upload error:', err);
      hapticError();
      Alert.alert('Upload failed', err?.message ?? 'Please try again.');
    } finally {
      setUploading(false);
    }
  }

  // Remove: confirm dialog → avatar_url = null (initials/color avatar wapas)
  function confirmRemoveAvatar() {
    if (!profile?.avatar_url) return;
    setAvatarMenu(false);
    // iOS me ek modal band hone ke baad doosra kholna padta hai
    setTimeout(() => {
      setDialog({
        icon: 'trash-outline',
        iconColor: COLORS.danger,
        iconBg: 'rgba(239,68,68,0.15)',
        title: 'Remove profile photo?',
        message: 'Your profile photo will be removed.',
        primaryLabel: 'Remove',
        secondaryLabel: 'Cancel',
        danger: true,
        onPrimary: () => {
          setDialog(null);
          removeAvatar();
        },
        onSecondary: () => setDialog(null),
      });
    }, 250);
  }

  async function removeAvatar() {
    if (!profile || uploading) return;
    if (!isOnline()) {
      Alert.alert('Offline', 'Cannot remove avatar while offline.');
      return;
    }
    setUploading(true);
    try {
      const oldUrl = profile.avatar_url;
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', profile.id);
      if (error) throw error;

      const nextProfile = { ...profile, avatar_url: null };
      setProfile(nextProfile);
      await syncCache({ profile: nextProfile });
      hapticSuccess();
      removeStorageFile(oldUrl);
    } catch (err: any) {
      console.warn('Avatar remove error:', err);
      hapticError();
      Alert.alert('Remove failed', err?.message ?? 'Please try again.');
    } finally {
      setUploading(false);
    }
  }

  async function saveChanges() {
    if (!profile || saving) return;
    if (!isOnline()) {
      Alert.alert('Offline', 'Cannot save changes while offline.');
      return;
    }
    const trimmedName = nameDraft.trim();
    const trimmedBio = bioDraft.trim();

    const nameChanged = trimmedName && trimmedName !== profile.display_name;
    const bioChanged = trimmedBio !== (profile.bio ?? '');

    if (!nameChanged && !bioChanged) return;

    Keyboard.dismiss();
    setSaving(true);
    try {
      const update: Record<string, any> = {};
      if (nameChanged) update.display_name = trimmedName;
      if (bioChanged) update.bio = trimmedBio;

      const { error } = await supabase
        .from('profiles')
        .update(update)
        .eq('id', profile.id);

      if (error) throw error;

      const nextProfile: Profile = {
        ...profile,
        display_name: nameChanged ? trimmedName : profile.display_name,
        bio: bioChanged ? trimmedBio : profile.bio,
      };
      setProfile(nextProfile);
      await syncCache({ profile: nextProfile });
      hapticSuccess();
    } catch (err: any) {
      hapticError();
      Alert.alert('Save failed', err?.message ?? 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function requestNotificationPermission() {
    if (Platform.OS === 'web') return;
    hapticLight();

    const { status: existing } = await Notifications.getPermissionsAsync();

    if (existing === 'granted') {
      setDialog({
        icon: 'notifications',
        iconColor: COLORS.teal,
        iconBg: 'rgba(34,211,184,0.15)',
        title: 'Notifications enabled',
        message:
          'You are all set. You will receive messages and status updates right away.',
        primaryLabel: 'Great',
        onPrimary: () => setDialog(null),
      });
      return;
    }

    const { status } = await Notifications.requestPermissionsAsync();
    setNotifPermission(status);

    if (status === 'granted') {
      hapticSuccess();
      setDialog({
        icon: 'checkmark-circle',
        iconColor: COLORS.teal,
        iconBg: 'rgba(34,211,184,0.15)',
        title: 'Notifications enabled',
        message:
          'You will now receive notifications. Please restart the app once for full effect.',
        primaryLabel: 'Got it',
        onPrimary: () => setDialog(null),
      });
    } else {
      hapticError();
      setDialog({
        icon: 'notifications-off',
        iconColor: COLORS.danger,
        iconBg: 'rgba(239,68,68,0.15)',
        title: 'Permission denied',
        message:
          'Enable notifications from phone settings:\n\nSettings → Apps → Airalance → Notifications',
        primaryLabel: 'OK',
        danger: true,
        onPrimary: () => setDialog(null),
      });
    }
  }

  function handleLogout() {
    hapticMedium();
    setDialog({
      icon: 'log-out-outline',
      iconColor: COLORS.danger,
      iconBg: 'rgba(239,68,68,0.15)',
      title: 'Log out?',
      message:
        'You will need to sign in again to access your chats and status.',
      primaryLabel: 'Log out',
      secondaryLabel: 'Cancel',
      danger: true,
      onPrimary: async () => {
        setDialog(null);
        setLoggingOut(true);
        try {
          const uid = myIdRef.current;
          if (uid) await AsyncStorage.removeItem(profileCacheKey(uid));
        } catch {}
        try {
          await dbWipeAll();
        } catch (err) {
          console.warn('[logout] SQLite wipe failed:', err);
        }
        await clearPushTokens(myIdRef.current);
        invalidateUserIdCache();
        try {
          await supabase.auth.signOut();
        } catch (err) {
          console.warn('[logout] signOut failed:', err);
        }
        setLoggingOut(false);
        router.replace('/(auth)/login');
      },
      onSecondary: () => setDialog(null),
    });
  }

  // hooks hamesha early return se PEHLE
  const listExtra = useMemo(
    () => ({ myFollowingIds, followsMeIds, toggleLoadingId }),
    [myFollowingIds, followsMeIds, toggleLoadingId]
  );
  if (dialog) lastDialogRef.current = dialog;
  // fade-out ke dauran dialog khali na dikhe
  const shownDialog = dialog ?? lastDialogRef.current;

  if (!profile) {
    return (
      <View style={[styles.safe, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Airalance!</Text>
          <View style={styles.headerBtn} />
        </View>
        {loading ? (
          <ScrollView
            contentContainerStyle={styles.scroll}
            showsVerticalScrollIndicator={false}
          >
            {showSkeleton ? <ProfileSkeleton /> : null}
          </ScrollView>
        ) : (
          <View style={styles.errorWrap}>
            <Ionicons
              name={online ? 'alert-circle-outline' : 'cloud-offline-outline'}
              size={40}
              color={COLORS.mist}
            />
            <Text style={styles.errorText}>
              {online ? "Couldn't load your profile" : "You're offline"}
            </Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => {
                setLoading(true);
                loadProfile();
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.retryBtnText}>Try again</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  }

  const verified = isVerified(profile);
  const statusShown = statusCount;

  return (
    <View style={[styles.safe, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Airalance!</Text>
        <TouchableOpacity
          onPress={() => router.push('/settings')}
          style={styles.headerBtn}
          activeOpacity={0.7}
        >
          <Ionicons name="settings-outline" size={19} color={COLORS.text} />
        </TouchableOpacity>
      </View>

      {!online && (
        <View style={styles.offlineBanner}>
          <Ionicons name="cloud-offline-outline" size={14} color="#FFFFFF" />
          <Text style={styles.offlineBannerText}>
            You're offline — showing cached profile
          </Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.topSection}>
          <TouchableOpacity
            onPress={openAvatarMenu}
            onLongPress={openAvatarMenu}
            delayLongPress={250}
            disabled={uploading}
            activeOpacity={0.85}
            style={styles.avatarWrap}
          >
            <StatusRing hasStatus={activeStatusCount > 0} viewed={true}>
              <Avatar
                name={profile.display_name}
                color={profile.avatar_color}
                avatarUrl={profile.avatar_url}
                size={80}
              />
            </StatusRing>

            <View style={styles.cameraBadge}>
              {uploading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="camera" size={11} color="#FFFFFF" />
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.rightCol}>
            <View style={styles.nameRow}>
              <Text style={styles.displayName} numberOfLines={1}>
                {profile.display_name}
              </Text>
              {verified && (
                <View style={styles.badgeWrap}>
                  <VerifiedBadge size={16} />
                </View>
              )}
            </View>

            <View style={styles.statsGrid}>
              <StatItem
                label="status"
                value={statusShown}
                onPress={() => router.push('/(tabs)/status')}
              />
              <StatItem
                label="followers"
                value={followersCount}
                onPress={() => loadFollowList('followers')}
              />
              <StatItem
                label="following"
                value={followingCount}
                onPress={() => loadFollowList('following')}
              />
            </View>
          </View>
        </View>

        <View style={styles.bioBlock}>
          <Text style={styles.username}>@{profile.username}</Text>
          {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
          {profile.bio_link ? (
            <Text style={styles.bioLink}>{profile.bio_link}</Text>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Full name</Text>
            <TextInput
              style={styles.infoInput}
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Your name"
              placeholderTextColor={COLORS.mist}
              underlineColorAndroid="transparent"
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Email</Text>
            <Text style={styles.infoValue} numberOfLines={1}>
              {email || '—'}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Username</Text>
            <View style={styles.usernameRow}>
              <Text style={styles.infoValue}>@{profile.username}</Text>
              {verified && (
                <View style={styles.badgeWrapSmall}>
                  <VerifiedBadge size={13} />
                </View>
              )}
            </View>
          </View>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.infoRow}
            onPress={requestNotificationPermission}
            activeOpacity={0.7}
          >
            <Text style={styles.infoLabel}>Notifications</Text>
            <Text
              style={[
                styles.infoValue,
                notifPermission === 'granted' && { color: COLORS.teal },
              ]}
            >
              {notifPermission === 'granted' ? 'Enabled ✓' : 'Tap to enable'}
            </Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.infoRow}
            onPress={handleLogout}
            activeOpacity={0.7}
            disabled={loggingOut}
          >
            <Text style={styles.infoLabel}>Account</Text>
            {loggingOut ? (
              <ActivityIndicator size="small" color={COLORS.danger} />
            ) : (
              <Text style={styles.logoutText}>Log out</Text>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <View style={styles.bioHeader}>
            <Text style={styles.infoLabel}>Bio</Text>
            <Text style={styles.bioCounter}>
              {bioDraft.length}/{CONSTANTS.MAX_BIO_LENGTH}
            </Text>
          </View>
          <TextInput
            style={styles.bioInput}
            value={bioDraft}
            onChangeText={(t) =>
              setBioDraft(t.slice(0, CONSTANTS.MAX_BIO_LENGTH))
            }
            placeholder="Write something about yourself…"
            placeholderTextColor={COLORS.mist}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            underlineColorAndroid="transparent"
          />
        </View>

        <TouchableOpacity
          style={[
            styles.saveBtn,
            (!nameDraft.trim() ||
              (nameDraft.trim() === profile.display_name &&
                bioDraft.trim() === (profile.bio ?? ''))) &&
              styles.saveBtnDisabled,
          ]}
          onPress={saveChanges}
          disabled={
            saving ||
            !nameDraft.trim() ||
            (nameDraft.trim() === profile.display_name &&
              bioDraft.trim() === (profile.bio ?? ''))
          }
          activeOpacity={0.85}
        >
          <LinearGradient
            colors={GRADIENTS.violet}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.saveBtnGradient}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.saveBtnText}>Save Changes</Text>
            )}
          </LinearGradient>
        </TouchableOpacity>
      </ScrollView>

      {/* Avatar preview (Instagram style): bada circle + Change / Remove */}
      <Modal
        visible={avatarMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setAvatarMenu(false)}
        statusBarTranslucent
      >
        <BlurView
          intensity={60}
          tint="dark"
          experimentalBlurMethod="dimezisBlurView"
          style={styles.blurBackdrop}
        >
          <Pressable
            style={styles.avatarMenuBackdrop}
            onPress={() => setAvatarMenu(false)}
          >
            <Pressable onPress={(e) => e.stopPropagation()} style={styles.avatarMenuBody}>
              <View style={styles.avatarPreviewRing}>
                <Avatar
                  name={profile.display_name}
                  color={profile.avatar_color}
                  avatarUrl={profile.avatar_url}
                  size={AVATAR_PREVIEW_SIZE}
                />
              </View>
              <Text style={styles.avatarPreviewName} numberOfLines={1}>
                {profile.display_name}
              </Text>
              <Text style={styles.avatarPreviewUser}>@{profile.username}</Text>

              <View style={styles.avatarMenuCard}>
                <TouchableOpacity
                  style={styles.avatarMenuItem}
                  onPress={() => {
                    setAvatarMenu(false);
                    // iOS: modal dismiss hone ke baad picker kholo
                    setTimeout(changeAvatar, 300);
                  }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="image-outline" size={20} color="#FFFFFF" />
                  <Text style={styles.avatarMenuText}>
                    {profile.avatar_url ? 'Change photo' : 'Add photo'}
                  </Text>
                </TouchableOpacity>

                {!!profile.avatar_url && (
                  <>
                    <View style={styles.avatarMenuDivider} />
                    <TouchableOpacity
                      style={styles.avatarMenuItem}
                      onPress={confirmRemoveAvatar}
                      activeOpacity={0.8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={20}
                        color={COLORS.danger}
                      />
                      <Text
                        style={[styles.avatarMenuText, { color: COLORS.danger }]}
                      >
                        Remove photo
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </Pressable>
          </Pressable>
        </BlurView>
      </Modal>

      {/* Crop editor — image chunne ke baad */}
      {cropAsset && (
        <ManualCropModal
          visible
          imageUri={cropAsset.uri}
          initialRatio="1:1"
          onCancel={() => setCropAsset(null)}
          onApply={handleCropApply}
        />
      )}

      {listTab && (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setListTab(null)}
        >
          <View style={styles.listModalWrap}>
            <SafeAreaView style={styles.listModal} edges={['top']}>
              <View style={styles.listHeader}>
                <TouchableOpacity
                  onPress={() => setListTab(null)}
                  style={styles.listHeaderBtn}
                  activeOpacity={0.7}
                >
                  <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                </TouchableOpacity>
                <View style={styles.listHeaderCenter}>
                  <Text style={styles.listHeaderUsername} numberOfLines={1}>
                    {profile.username}
                  </Text>
                  {verified && (
                    <View style={styles.badgeWrapSmall}>
                      <VerifiedBadge size={13} />
                    </View>
                  )}
                </View>
                <View style={styles.listHeaderBtn} />
              </View>

              <View style={styles.listTabsRow}>
                <TouchableOpacity
                  onPress={() => loadFollowList('followers')}
                  style={styles.listTabBtn}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.listTabText,
                      listTab === 'followers' && styles.listTabTextActive,
                    ]}
                  >
                    {followersCount === null ? '' : `${followersCount} `}
                    followers
                  </Text>
                  {listTab === 'followers' && (
                    <View style={styles.listTabUnderline} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => loadFollowList('following')}
                  style={styles.listTabBtn}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.listTabText,
                      listTab === 'following' && styles.listTabTextActive,
                    ]}
                  >
                    {followingCount === null ? '' : `${followingCount} `}
                    following
                  </Text>
                  {listTab === 'following' && (
                    <View style={styles.listTabUnderline} />
                  )}
                </TouchableOpacity>
              </View>

              {listLoading ? (
                <View style={styles.listLoading}>
                  <ActivityIndicator color={COLORS.violet} />
                </View>
              ) : listUsers.length === 0 ? (
                <View style={styles.listEmpty}>
                  <Ionicons
                    name="people-outline"
                    size={38}
                    color={COLORS.mist}
                  />
                  <Text style={styles.listEmptyText}>
                    {listTab === 'followers'
                      ? 'No followers yet'
                      : 'Not following anyone yet'}
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={listUsers}
                  extraData={listExtra}
                  keyExtractor={(item) => item.id}
                  initialNumToRender={12}
                  windowSize={7}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.listContent}
                  renderItem={({ item }) => {
                    const isMe = item.id === profile.id;
                    const isFollowing = myFollowingIds.has(item.id);
                    const followsMe = followsMeIds.has(item.id);
                    const busy = toggleLoadingId === item.id;

                    return (
                      <TouchableOpacity
                        style={styles.personRow}
                        onPress={() => {
                          setListTab(null);
                          router.push(`/profile/${item.id}`);
                        }}
                        activeOpacity={0.7}
                      >
                        <Avatar
                          name={item.display_name}
                          color={item.avatar_color}
                          avatarUrl={item.avatar_url}
                          size={46}
                        />
                        <View style={styles.personInfo}>
                          <View style={styles.personNameRow}>
                            <Text style={styles.personName} numberOfLines={1}>
                              {item.display_name}
                            </Text>
                            {isVerified(item) && (
                              <View style={styles.badgeWrapSmall}>
                                <VerifiedBadge size={13} />
                              </View>
                            )}
                          </View>
                          <Text
                            style={styles.personUsername}
                            numberOfLines={1}
                          >
                            {item.username}
                          </Text>
                        </View>

                        {!isMe && (
                          <TouchableOpacity
                            style={[
                              styles.followBtnSmall,
                              isFollowing && styles.followBtnSmallFollowing,
                            ]}
                            onPress={() => toggleFollowFromList(item.id)}
                            disabled={busy}
                            activeOpacity={0.85}
                          >
                            <Text
                              style={[
                                styles.followBtnSmallText,
                                isFollowing &&
                                  styles.followBtnSmallTextFollowing,
                              ]}
                            >
                              {isFollowing
                                ? 'Following'
                                : followsMe
                                ? 'Follow back'
                                : 'Follow'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </TouchableOpacity>
                    );
                  }}
                />
              )}
            </SafeAreaView>
          </View>
        </Modal>
      )}

      <Modal
        visible={!!dialog}
        transparent
        animationType="fade"
        onRequestClose={() => setDialog(null)}
        statusBarTranslucent
      >
        <BlurView
          intensity={50}
          tint="dark"
          experimentalBlurMethod="dimezisBlurView"
          style={styles.blurBackdrop}
        >
          <Pressable
            style={styles.backdropPress}
            onPress={() => setDialog(null)}
          >
            <Pressable
              style={styles.dialogCard}
              onPress={(e) => e.stopPropagation()}
            >
              {shownDialog && (
                <>
                  <View
                    style={[
                      styles.dialogIconWrap,
                      { backgroundColor: shownDialog.iconBg },
                    ]}
                  >
                    <Ionicons
                      name={shownDialog.icon}
                      size={22}
                      color={shownDialog.iconColor}
                    />
                  </View>

                  <Text style={styles.dialogTitle}>{shownDialog.title}</Text>
                  <Text style={styles.dialogSub}>{shownDialog.message}</Text>

                  <View style={styles.dialogButtons}>
                    {shownDialog.secondaryLabel && (
                      <TouchableOpacity
                        style={styles.dialogBtnSecondary}
                        onPress={shownDialog.onSecondary}
                        activeOpacity={0.75}
                      >
                        <Text style={styles.dialogBtnSecondaryText}>
                          {shownDialog.secondaryLabel}
                        </Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={[
                        shownDialog.danger
                          ? styles.dialogBtnDanger
                          : styles.dialogBtnPrimary,
                        !shownDialog.secondaryLabel && { flex: 1 },
                      ]}
                      onPress={shownDialog.onPrimary}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.dialogBtnPrimaryText}>
                        {shownDialog.primaryLabel}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </Pressable>
          </Pressable>
        </BlurView>
      </Modal>
    </View>
  );
}

function StatItem({
  label,
  value,
  onPress,
}: {
  label: string;
  value: number | null;
  onPress?: () => void;
}) {
  return (
    <TouchableOpacity
      style={styles.statItem}
      onPress={onPress}
      activeOpacity={0.6}
    >
      <Text style={styles.statValue}>
        {value === null ? '—' : formatCount(value)}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#000000' },
  scroll: { paddingBottom: SPACING.lg },

  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: '#B45309',
  },
  offlineBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: FONTS.bodyMedium,
    flexShrink: 1,
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  headerTitle: {
    fontSize: 24,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  headerBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  topSection: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 14,
  },
  avatarWrap: { position: 'relative' },
  cameraBadge: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.violet,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#000000',
  },

  rightCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 10,
  },

  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  displayName: {
    fontSize: 18,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    flexShrink: 1,
    includeFontPadding: false,
    textAlignVertical: 'center',
  } as any,
  badgeWrap: {
    marginLeft: 2,
    marginTop: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badgeWrapSmall: {
    marginLeft: 2,
    marginTop: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },

  statsGrid: {
    flexDirection: 'row',
  },
  statItem: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 2,
  },
  statValue: {
    fontSize: 17,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    lineHeight: 20,
    includeFontPadding: false,
  } as any,
  statLabel: {
    fontSize: 11.5,
    fontFamily: FONTS.body,
    color: 'rgba(255,255,255,0.7)',
  },

  bioBlock: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 16,
  },
  username: {
    fontSize: 14,
    fontFamily: FONTS.bodySemiBold,
    color: '#FFFFFF',
  },
  bio: {
    fontSize: 13.5,
    fontFamily: FONTS.body,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 5,
    lineHeight: 19,
  },
  bioLink: {
    fontSize: 13.5,
    fontFamily: FONTS.bodySemiBold,
    color: COLORS.teal,
    marginTop: 5,
  },

  card: {
    marginHorizontal: 18,
    marginBottom: 10,
    backgroundColor: '#121212',
    borderWidth: 1,
    borderColor: '#1F1F23',
    borderRadius: RADII.xl,
    overflow: 'hidden',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  infoLabel: {
    fontSize: 13,
    fontFamily: FONTS.body,
    color: COLORS.mist,
    letterSpacing: 0.2,
  },
  infoValue: {
    fontSize: 14,
    fontFamily: FONTS.bodyMedium,
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign: 'right',
  },
  infoInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: FONTS.body,
    color: '#FFFFFF',
    textAlign: 'right',
    paddingVertical: 0,
    borderWidth: 0,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    outlineStyle: 'none',
    outlineWidth: 0,
    outlineColor: 'transparent',
    boxShadow: 'none',
  } as any,
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  divider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginLeft: 18,
  },
  logoutText: {
    fontSize: 14,
    fontFamily: FONTS.bodyMedium,
    color: COLORS.danger,
  },

  bioHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 6,
  },
  bioCounter: {
    fontSize: 10.5,
    fontFamily: FONTS.body,
    color: COLORS.mist,
    opacity: 0.7,
  },
  bioInput: {
    paddingHorizontal: 18,
    paddingBottom: 12,
    fontSize: 14,
    fontFamily: FONTS.body,
    color: '#FFFFFF',
    minHeight: 70,
    lineHeight: 20,
    borderWidth: 0,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    outlineStyle: 'none',
    outlineWidth: 0,
    outlineColor: 'transparent',
    boxShadow: 'none',
  } as any,

  saveBtn: {
    marginHorizontal: 18,
    marginTop: 10,
    borderRadius: RADII.full,
    overflow: 'hidden',
  },
  saveBtnDisabled: { opacity: 0.4 },
  saveBtnGradient: {
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontFamily: FONTS.bodySemiBold,
    letterSpacing: 0.3,
  },

  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingBottom: 80,
  },
  errorText: {
    color: COLORS.mist,
    fontSize: 14.5,
    fontFamily: FONTS.body,
  },
  retryBtn: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: RADII.full,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontFamily: FONTS.bodySemiBold,
  },

  listModalWrap: { flex: 1, backgroundColor: '#000000' },
  listModal: { flex: 1, backgroundColor: '#000000' },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  listHeaderBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listHeaderCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  listHeaderUsername: {
    fontSize: 16,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    includeFontPadding: false,
    textAlignVertical: 'center',
  } as any,
  listTabsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  listTabBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    position: 'relative',
  },
  listTabText: {
    fontSize: 14,
    fontFamily: FONTS.bodySemiBold,
    color: 'rgba(255,255,255,0.45)',
  },
  listTabTextActive: { color: '#FFFFFF' },
  listTabUnderline: {
    position: 'absolute',
    bottom: -1,
    height: 1.5,
    width: '100%',
    backgroundColor: '#FFFFFF',
  },
  listLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  listEmptyText: {
    color: COLORS.mist,
    fontSize: 14.5,
    fontFamily: FONTS.body,
  },
  listContent: {
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  personInfo: { flex: 1, minWidth: 0 },
  personNameRow: { flexDirection: 'row', alignItems: 'center' },
  personName: {
    fontSize: 14.5,
    fontFamily: FONTS.bodySemiBold,
    color: '#FFFFFF',
    flexShrink: 1,
    includeFontPadding: false,
    textAlignVertical: 'center',
  } as any,
  personUsername: {
    fontSize: 12.5,
    fontFamily: FONTS.body,
    color: COLORS.mist,
    marginTop: 2,
  },

  followBtnSmall: {
    minWidth: 100,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#E54E60',
    alignItems: 'center',
    justifyContent: 'center',
  },
  followBtnSmallFollowing: {
    backgroundColor: '#2E2E2E',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  followBtnSmallText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: FONTS.bodySemiBold,
  },
  followBtnSmallTextFollowing: {
    color: '#FFFFFF',
  },

  skeletonContainer: {
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  skeletonTopSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 12,
  },
  skeletonRightCol: {
    flex: 1,
    gap: 10,
  },
  skeletonStatsGrid: {
    flexDirection: 'row',
  },
  skeletonStatItem: {
    flex: 1,
    gap: 2,
  },
  skeletonBioBlock: {
    marginTop: 8,
    marginBottom: 16,
    gap: 6,
  },
  skeletonCard: {
    backgroundColor: '#121212',
    borderWidth: 1,
    borderColor: '#1F1F23',
    borderRadius: RADII.xl,
    overflow: 'hidden',
    marginBottom: 10,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },

  blurBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  avatarMenuBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  avatarMenuBody: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
  },
  avatarPreviewRing: {
    padding: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 16,
  },
  avatarPreviewName: {
    marginTop: 16,
    fontSize: 18,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  avatarPreviewUser: {
    marginTop: 2,
    fontSize: 13.5,
    fontFamily: FONTS.body,
    color: COLORS.mistLight,
  },
  avatarMenuCard: {
    width: '100%',
    marginTop: 22,
    backgroundColor: 'rgba(20,22,30,0.96)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  avatarMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
    paddingHorizontal: 18,
  },
  avatarMenuText: {
    fontSize: 14.5,
    fontFamily: FONTS.bodyMedium,
    color: '#FFFFFF',
  },
  avatarMenuDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginLeft: 18,
  },
  backdropPress: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: 'rgba(20,22,30,0.96)',
    borderRadius: 20,
    paddingTop: 20,
    paddingBottom: 10,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 16,
  },
  dialogIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 12,
  },
  dialogTitle: {
    fontSize: 16,
    fontFamily: FONTS.displayBold,
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 5,
    paddingHorizontal: 12,
  },
  dialogSub: {
    fontSize: 13,
    fontFamily: FONTS.body,
    color: COLORS.mistLight,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
    paddingHorizontal: 12,
  },
  dialogButtons: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 8,
    marginTop: 4,
  },
  dialogBtnSecondary: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
  },
  dialogBtnSecondaryText: {
    fontSize: 14,
    fontFamily: FONTS.bodySemiBold,
    color: COLORS.mistLight,
  },
  dialogBtnPrimary: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: COLORS.violet,
    alignItems: 'center',
  },
  dialogBtnDanger: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: COLORS.danger,
    alignItems: 'center',
  },
  dialogBtnPrimaryText: {
    fontSize: 14,
    fontFamily: FONTS.bodySemiBold,
    color: '#FFFFFF',
  },
});
