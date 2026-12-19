// app/games/racer.tsx
// AIRA GP — Asphalt-style street racing inside Airalance.
// Screens: Menu -> Garage / Track -> Race (countdown, HUD, pause) -> Results.
// Logic lives in lib/games/racerEngine.ts (pure, tested); art is hand-drawn
// SVG (components/games/RacerArt.tsx) so the whole game ships over OTA.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient as SvgGradient,
  Path,
  Polygon,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { COLORS, FONTS } from '../../constants/theme';
import { initSfx, play, haptic, isMuted, setMuted } from '../../lib/games/sfx';
import { CarRear, CarSide, Skyline, shade } from '../../components/games/RacerArt';
import {
  CARS,
  TRACKS,
  CarDef,
  TrackDef,
  RaceState,
  RaceInput,
  createRace,
  stepRace,
  raceRewards,
  currentRank,
  kmhOf,
  carMaxSpeed,
  findSegment,
  projectPoint,
  clamp,
  lerp,
  VIEW_W,
  VIEW_H,
  SEG_LEN,
  ROAD_W,
  CAM_H,
  PLAYER_Z,
  DRAW_DIST,
} from '../../lib/games/racerEngine';

const SAVE_KEY = 'aira-gp-save-v1';

type Save = {
  coins: number;
  best: number;
  races: number;
  wins: number;
  car: string;
  track: string;
  owned: string[];
  upgrades: Record<string, number>;
};

const DEFAULT_SAVE: Save = {
  coins: 650,
  best: 0,
  races: 0,
  wins: 0,
  car: 'phantom',
  track: 'city',
  owned: ['phantom'],
  upgrades: {},
};

type Screen = 'menu' | 'garage' | 'track' | 'race';

const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
};

export default function RacerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const [screen, setScreen] = useState<Screen>('menu');
  const [save, setSave] = useState<Save>(DEFAULT_SAVE);
  const [toast, setToast] = useState('');
  const [paused, setPaused] = useState(false);
  const [result, setResult] = useState<{
    rank: number;
    coins: number;
    score: number;
    time: number;
    topKmh: number;
  } | null>(null);
  const [, setFrame] = useState(0);
  const [mutedUi, setMutedUi] = useState(isMuted());

  const raceRef = useRef<RaceState | null>(null);
  const inputRef = useRef<RaceInput>({
    left: false,
    right: false,
    brake: false,
    nitro: false,
    dragSteer: null,
  });
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef(0);
  const pausedRef = useRef(false);
  const rewardedRef = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{ x: number } | null>(null);

  const car: CarDef = useMemo(
    () => CARS.find((c) => c.id === save.car) ?? CARS[0],
    [save.car]
  );
  const track: TrackDef = useMemo(
    () => TRACKS.find((t) => t.id === save.track) ?? TRACKS[0],
    [save.track]
  );
  const upgradeLevel = save.upgrades[car.id] ?? 0;
  const effectiveCar: CarDef = useMemo(
    () => ({
      ...car,
      speed: Math.min(99, car.speed + upgradeLevel * 2),
      accel: Math.min(99, car.accel + upgradeLevel * 2),
      nitro: Math.min(99, car.nitro + upgradeLevel * 2),
      handling: Math.min(99, car.handling + upgradeLevel * 2),
    }),
    [car, upgradeLevel]
  );

  useEffect(() => {
    initSfx();
    AsyncStorage.getItem(SAVE_KEY)
      .then((raw) => {
        if (raw) setSave({ ...DEFAULT_SAVE, ...JSON.parse(raw) });
      })
      .catch(() => {});
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const persist = useCallback((next: Save) => {
    setSave(next);
    AsyncStorage.setItem(SAVE_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 1250);
  }, []);

  /* ---------------- race loop ---------------- */

  const stopLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  const loop = useCallback(
    (ts: number) => {
      const st = raceRef.current;
      if (!st) return;
      rafRef.current = requestAnimationFrame(loop);
      const dt = clamp((ts - lastTsRef.current) / 1000, 0, 0.033) || 0.016;
      lastTsRef.current = ts;
      if (!pausedRef.current) {
        const events = stepRace(st, inputRef.current, dt);
        for (const e of events) {
          if (e.type === 'beep') play('tap', 0.8);
          else if (e.type === 'go') {
            play('whoosh');
            haptic('medium');
            showToast(e.perfect ? 'PERFECT START!' : 'GO!');
          } else if (e.type === 'coin') play('pocket', 0.55);
          else if (e.type === 'nearMiss') {
            play('combo', 0.8);
            showToast(`Near miss x${e.combo}  +${e.points}`);
          } else if (e.type === 'crash') {
            play('hit');
            haptic('error');
            showToast('Crash! Speed gir gayi');
          } else if (e.type === 'driftStart') play('whoosh', 0.5);
          else if (e.type === 'driftEnd') showToast(`Drift +${e.points}`);
          else if (e.type === 'slipstream') {
            play('whoosh');
            showToast('Slipstream boost!');
          } else if (e.type === 'overtake') {
            play('select', 0.7);
            showToast(`Position ${e.rank} / 8`);
          } else if (e.type === 'finish' && !rewardedRef.current) {
            rewardedRef.current = true;
            const r = raceRewards(st);
            setResult({
              rank: r.rank,
              coins: r.coins,
              score: r.score,
              time: st.raceTime,
              topKmh: st.topKmh,
            });
            setSave((prev) => {
              const next: Save = {
                ...prev,
                coins: prev.coins + r.coins,
                races: prev.races + 1,
                wins: prev.wins + (r.rank === 1 ? 1 : 0),
                best: Math.max(prev.best, r.score),
              };
              AsyncStorage.setItem(SAVE_KEY, JSON.stringify(next)).catch(() => {});
              return next;
            });
            play(r.rank <= 3 ? 'win' : 'lose');
            haptic(r.rank === 1 ? 'success' : 'medium');
          }
        }
      }
      setFrame((f) => f + 1);
    },
    [showToast]
  );

  const startRace = useCallback(() => {
    raceRef.current = createRace(effectiveCar, track, Math.floor(Math.random() * 100000));
    inputRef.current = { left: false, right: false, brake: false, nitro: false, dragSteer: null };
    rewardedRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    setResult(null);
    setScreen('race');
    lastTsRef.current = performance.now();
    stopLoop();
    rafRef.current = requestAnimationFrame(loop);
    play('select');
  }, [effectiveCar, track, loop, stopLoop]);

  const quitRace = useCallback(
    (to: Screen) => {
      stopLoop();
      raceRef.current = null;
      pausedRef.current = false;
      setPaused(false);
      setResult(null);
      setScreen(to);
    },
    [stopLoop]
  );

  const togglePause = useCallback(() => {
    const st = raceRef.current;
    if (!st || st.phase === 'finished') return;
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
    lastTsRef.current = performance.now();
    play('tap');
  }, []);

  const hold = (key: 'left' | 'right' | 'brake' | 'nitro') => ({
    onPressIn: () => {
      inputRef.current[key] = true;
    },
    onPressOut: () => {
      inputRef.current[key] = false;
    },
  });

  /* ---------------- shared chrome ---------------- */

  const wallet = (
    <View style={s.wallet}>
      <View style={s.coinDot} />
      <Text style={s.walletText}>{save.coins.toLocaleString()}</Text>
    </View>
  );

  const topBar = (title: string, sub: string, onBack: () => void) => (
    <View style={s.topBar}>
      <TouchableOpacity style={s.iconBtn} onPress={onBack} activeOpacity={0.7}>
        <Ionicons name="chevron-back" size={20} color="#fff" />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={s.topTitle}>{title}</Text>
        <Text style={s.topSub}>{sub}</Text>
      </View>
      {wallet}
    </View>
  );

  /* ---------------- menu ---------------- */

  const renderMenu = () => (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingBottom: 28 + insets.bottom }}
      showsVerticalScrollIndicator={false}
    >
      <LinearGradient
        colors={['#1B1038', '#2A1454', COLORS.ink900]}
        style={[s.hero, { paddingTop: insets.top + 12 }]}
      >
        {topBar('Airalance Games', 'Neon racing league', () => router.back())}
        <Text style={s.gameTitle}>
          <Text style={{ color: '#EDE9FE' }}>AIRA </Text>
          <Text style={{ color: COLORS.teal }}>GP</Text>
        </Text>
        <Text style={s.tagline}>SEASON 01 {'//'} NEON LEAGUE</Text>
        <Svg width={winW - 32} height={236} viewBox="0 0 720 470">
          <Defs>
            <SvgGradient id="heroSky" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={track.sky[0]} />
              <Stop offset="0.55" stopColor={track.sky[1]} />
              <Stop offset="1" stopColor={track.sky[2]} />
            </SvgGradient>
          </Defs>
          <Rect x={0} y={0} width={720} height={470} rx={26} fill="url(#heroSky)" />
          <Circle cx={560} cy={104} r={40} fill={track.sun} opacity={0.9} />
          <Skyline width={720} baseY={322} seed={5} />
          <Polygon points="238,322 482,322 700,470 20,470" fill="#202636" />
          <Polygon points="238,322 252,322 92,470 20,470" fill={COLORS.violet} opacity={0.85} />
          <Polygon points="468,322 482,322 700,470 628,470" fill={COLORS.teal} opacity={0.85} />
          <Polygon points="354,330 366,330 372,470 348,470" fill="rgba(255,255,255,0.55)" />
          <CarRear x={360} y={368} w={356} color={effectiveCar.color} accent={effectiveCar.accent} glow />
        </Svg>
      </LinearGradient>

      <View style={s.body}>
        <TouchableOpacity activeOpacity={0.88} onPress={startRace}>
          <LinearGradient
            colors={['#9C82FF', COLORS.violet, COLORS.teal]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={s.raceBtn}
          >
            <View style={s.playCircle}>
              <Ionicons name="play" size={22} color="#fff" />
            </View>
            <View>
              <Text style={s.raceBtnText}>RACE</Text>
              <Text style={s.raceBtnSub}>
                {track.name} · {effectiveCar.name}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={24} color="rgba(255,255,255,0.85)" />
          </LinearGradient>
        </TouchableOpacity>

        <View style={s.menuGrid}>
          <TouchableOpacity style={s.menuCard} activeOpacity={0.85} onPress={() => setScreen('garage')}>
            <Svg width="100%" height={62} viewBox="0 0 320 120">
              <Ellipse cx={160} cy={98} rx={128} ry={15} fill="none" stroke={COLORS.teal} strokeWidth={3} opacity={0.75} />
              <CarSide x={160} y={58} w={252} color={effectiveCar.color} accent={effectiveCar.accent} />
            </Svg>
            <Text style={s.menuCardTitle}>GARAGE</Text>
            <Text style={s.menuCardSub}>
              {effectiveCar.name} · Lv {upgradeLevel}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.menuCard} activeOpacity={0.85} onPress={() => setScreen('track')}>
            <Svg width="100%" height={62} viewBox="0 0 320 120">
              <Rect x={0} y={0} width={320} height={120} rx={12} fill={track.sky[1]} />
              <Skyline width={320} baseY={86} seed={9} />
              <Path
                d="M -10 118 C 80 70, 130 118, 200 76 S 300 40, 335 58"
                stroke={COLORS.teal}
                strokeWidth={7}
                fill="none"
                strokeLinecap="round"
              />
              <Path
                d="M -10 118 C 80 70, 130 118, 200 76 S 300 40, 335 58"
                stroke="#fff"
                strokeWidth={2}
                strokeDasharray="8 9"
                fill="none"
              />
            </Svg>
            <Text style={s.menuCardTitle}>TRACK</Text>
            <Text style={s.menuCardSub}>{track.name}</Text>
          </TouchableOpacity>
        </View>

        <View style={s.statsRow}>
          {[
            ['BEST SCORE', save.best.toLocaleString()],
            ['RACES', String(save.races)],
            ['WINS', String(save.wins)],
          ].map(([k, v]) => (
            <View key={k} style={s.statCard}>
              <Text style={s.statLabel}>{k}</Text>
              <Text style={s.statValue}>{v}</Text>
            </View>
          ))}
        </View>
        <Text style={s.hint}>
          8 racers · drift, slipstream aur near-miss bonus{'\n'}
          Steering: ◀ ▶ dabakar rakho ya road par drag karo
        </Text>
      </View>
    </ScrollView>
  );

  /* ---------------- garage ---------------- */

  const statBar = (label: string, value: number) => (
    <View style={s.barRow} key={label}>
      <Text style={s.barLabel}>{label}</Text>
      <View style={s.barTrack}>
        <LinearGradient
          colors={[COLORS.violet, COLORS.teal]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[s.barFill, { width: `${clamp(value, 0, 100)}%` }]}
        />
      </View>
      <Text style={s.barValue}>{value}</Text>
    </View>
  );

  const renderGarage = () => {
    const owned = save.owned.includes(car.id);
    const upCost = 300 + upgradeLevel * 250;
    return (
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[s.body, { paddingTop: insets.top + 12, paddingBottom: 28 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        {topBar('Garage', 'Apni car chuno, upgrade karo', () => setScreen('menu'))}
        <View style={s.showroom}>
          <Svg width={winW - 32} height={252} viewBox="0 0 720 500">
            <Defs>
              <SvgGradient id="showSky" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#150E2E" />
                <Stop offset="0.6" stopColor="#241447" />
                <Stop offset="1" stopColor="#0A0C12" />
              </SvgGradient>
            </Defs>
            <Rect x={0} y={0} width={720} height={500} rx={26} fill="url(#showSky)" />
            <Line x1={40} y1={88} x2={300} y2={88} stroke={COLORS.violet} strokeWidth={5} strokeLinecap="round" opacity={0.8} />
            <Line x1={430} y1={64} x2={680} y2={64} stroke={COLORS.teal} strokeWidth={5} strokeLinecap="round" opacity={0.8} />
            <Skyline width={720} baseY={356} seed={4} tone="#0A0F1E" />
            <Ellipse cx={360} cy={402} rx={272} ry={42} fill="#0D1120" stroke={COLORS.teal} strokeWidth={4} />
            <Ellipse cx={360} cy={402} rx={222} ry={31} fill="none" stroke={COLORS.violet} strokeWidth={3} opacity={0.8} />
            <CarSide x={360} y={318} w={520} color={effectiveCar.color} accent={effectiveCar.accent} />
          </Svg>
          <View style={s.carNameRow}>
            <View>
              <Text style={s.carTier}>{car.tier} · LEVEL {upgradeLevel}</Text>
              <Text style={s.carName}>{car.name}</Text>
            </View>
            {!owned && (
              <View style={s.pricePill}>
                <View style={s.coinDot} />
                <Text style={s.priceText}>{car.price.toLocaleString()}</Text>
              </View>
            )}
          </View>
          {statBar('SPEED', effectiveCar.speed)}
          {statBar('ACCEL', effectiveCar.accel)}
          {statBar('NITRO', effectiveCar.nitro)}
          {statBar('HANDLING', effectiveCar.handling)}
        </View>

        <View style={s.thumbRow}>
          {CARS.map((c) => {
            const isSel = c.id === save.car;
            const isOwned = save.owned.includes(c.id);
            return (
              <TouchableOpacity
                key={c.id}
                activeOpacity={0.85}
                style={[s.thumb, isSel && s.thumbSel]}
                onPress={() => {
                  play('select', 0.7);
                  persist({ ...save, car: c.id });
                }}
              >
                <Svg width="100%" height={52} viewBox="0 0 320 130">
                  <CarSide x={160} y={64} w={252} color={c.color} accent={c.accent} />
                </Svg>
                <Text style={s.thumbName}>{c.name}</Text>
                <Text style={s.thumbSub}>
                  {isSel ? 'SELECTED' : isOwned ? 'OWNED' : `● ${c.price.toLocaleString()}`}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {!owned ? (
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              if (save.coins < car.price) {
                play('error');
                showToast('Coins kam hain — race jeeto, coins kamao');
                return;
              }
              play('win', 0.8);
              haptic('success');
              persist({
                ...save,
                coins: save.coins - car.price,
                owned: [...save.owned, car.id],
              });
              showToast(`${car.name} unlock ho gayi!`);
            }}
          >
            <LinearGradient colors={['#F59E0B', '#F43F5E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.bigBtn}>
              <Ionicons name="lock-open" size={19} color="#fff" />
              <Text style={s.bigBtnText}>UNLOCK · {car.price.toLocaleString()} coins</Text>
            </LinearGradient>
          </TouchableOpacity>
        ) : upgradeLevel < 5 ? (
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              if (save.coins < upCost) {
                play('error');
                showToast('Coins kam hain — race jeeto, coins kamao');
                return;
              }
              play('combo');
              haptic('success');
              persist({
                ...save,
                coins: save.coins - upCost,
                upgrades: { ...save.upgrades, [car.id]: upgradeLevel + 1 },
              });
              showToast(`${car.name} Level ${upgradeLevel + 1}!`);
            }}
          >
            <LinearGradient colors={[COLORS.violet, COLORS.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.bigBtn}>
              <Ionicons name="arrow-up-circle" size={20} color="#fff" />
              <Text style={s.bigBtnText}>UPGRADE · {upCost.toLocaleString()} coins</Text>
            </LinearGradient>
          </TouchableOpacity>
        ) : (
          <View style={[s.bigBtn, { backgroundColor: COLORS.ink700 }]}>
            <Ionicons name="trophy" size={19} color="#F59E0B" />
            <Text style={s.bigBtnText}>MAX LEVEL</Text>
          </View>
        )}
        <TouchableOpacity style={s.ghostBtn} activeOpacity={0.85} onPress={startRace}>
          <Ionicons name="play" size={18} color="#fff" />
          <Text style={s.ghostBtnText}>Isi car se race karo</Text>
        </TouchableOpacity>
        {!!toast && <Text style={s.inlineToast}>{toast}</Text>}
      </ScrollView>
    );
  };

  /* ---------------- track select ---------------- */

  const renderTrack = () => (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[s.body, { paddingTop: insets.top + 12, paddingBottom: 28 + insets.bottom }]}
      showsVerticalScrollIndicator={false}
    >
      {topBar('Select Track', 'Har track ka alag mood', () => setScreen('menu'))}
      {TRACKS.map((t) => {
        const isSel = t.id === save.track;
        return (
          <TouchableOpacity
            key={t.id}
            activeOpacity={0.88}
            style={[s.trackCard, isSel && s.trackCardSel]}
            onPress={() => {
              play('select', 0.7);
              persist({ ...save, track: t.id });
            }}
          >
            <Svg width={winW - 36} height={118} viewBox="0 0 720 240">
              <Defs>
                <SvgGradient id={`trk-${t.id}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={t.sky[0]} />
                  <Stop offset="0.55" stopColor={t.sky[1]} />
                  <Stop offset="1" stopColor={t.sky[2]} />
                </SvgGradient>
              </Defs>
              <Rect x={0} y={0} width={720} height={240} rx={18} fill={`url(#trk-${t.id})`} />
              <Circle cx={596} cy={58} r={30} fill={t.sun} opacity={0.92} />
              <Skyline width={720} baseY={176} seed={t.id.length * 3} />
              <Polygon points="292,176 428,176 640,240 80,240" fill={t.roadA} />
              <Polygon points="292,176 304,176 150,240 80,240" fill={t.rumbleA} />
              <Polygon points="416,176 428,176 640,240 570,240" fill={t.rumbleA} />
              <Polygon points="355,182 365,182 370,240 350,240" fill={t.lane} opacity={0.8} />
            </Svg>
            <View style={s.trackMeta}>
              <View style={{ flex: 1 }}>
                <Text style={s.trackName}>{t.name}</Text>
                <Text style={s.trackDesc}>{t.desc}</Text>
              </View>
              {isSel && <Ionicons name="checkmark-circle" size={26} color={COLORS.teal} />}
            </View>
          </TouchableOpacity>
        );
      })}
      <TouchableOpacity activeOpacity={0.88} onPress={startRace}>
        <LinearGradient colors={['#9C82FF', COLORS.violet, COLORS.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.bigBtn}>
          <Ionicons name="play" size={20} color="#fff" />
          <Text style={s.bigBtnText}>RACE · {track.name}</Text>
        </LinearGradient>
      </TouchableOpacity>
    </ScrollView>
  );

  /* ---------------- race ---------------- */

  const renderRaceScene = (st: RaceState) => {
    const t = st.track;
    const baseSeg = findSegment(st.built, st.position);
    const basePct = (st.position % SEG_LEN) / SEG_LEN;
    const playerSeg = findSegment(st.built, st.position + PLAYER_Z);
    const playerPct = ((st.position + PLAYER_Z) % SEG_LEN) / SEG_LEN;
    const playerY = lerp(playerSeg.y1, playerSeg.y2, playerPct);
    const camY = playerY + CAM_H;

    type Proj = { x: number; y: number; w: number };
    type Row = {
      segIndex: number;
      p1: Proj;
      p2: Proj;
      clip: number;
      fog: number;
    };
    const rows: Row[] = [];
    const paths: Record<string, string[]> = {
      groundA: [], groundB: [], roadA: [], roadB: [],
      rumbleA: [], rumbleB: [], lane: [],
    };
    const poly = (arr: string[], x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number) => {
      arr.push(`M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}L${x3.toFixed(1)} ${y3.toFixed(1)}L${x4.toFixed(1)} ${y4.toFixed(1)}Z`);
    };

    let maxY = VIEW_H;
    let x = 0;
    let dx = -(baseSeg.curve * basePct);
    const nSeg = st.built.segments.length;
    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = st.built.segments[(baseSeg.index + n) % nSeg];
      const looped = seg.index < baseSeg.index;
      const zOff = looped ? st.built.trackLength : 0;
      const p1 = projectPoint(0, seg.y1, seg.z1 + zOff, st.playerX * ROAD_W - x, camY, st.position);
      const p2 = projectPoint(0, seg.y2, seg.z2 + zOff, st.playerX * ROAD_W - x - dx, camY, st.position);
      x += dx;
      dx += seg.curve;
      if (p1.camZ <= 10 || p2.y >= p1.y || p2.y >= maxY) continue;
      const fog = Math.pow(n / DRAW_DIST, 2.1);
      rows.push({ segIndex: seg.index, p1, p2, clip: maxY, fog });
      const g = seg.alt ? 'groundB' : 'groundA';
      paths[g].push(`M0 ${p2.y.toFixed(1)}H${VIEW_W}V${p1.y.toFixed(1)}H0Z`);
      const r1 = p1.w / 7;
      const r2 = p2.w / 7;
      poly(paths[seg.alt ? 'rumbleA' : 'rumbleB'], p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y);
      poly(paths[seg.alt ? 'rumbleB' : 'rumbleA'], p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y);
      poly(paths[seg.alt ? 'roadB' : 'roadA'], p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y);
      if (seg.alt) {
        const lw1 = Math.max(1, p1.w * 0.018);
        const lw2 = Math.max(1, p2.w * 0.018);
        [-1 / 3, 1 / 3].forEach((lane) => {
          poly(paths.lane, p1.x + lane * p1.w - lw1, p1.y, p1.x + lane * p1.w + lw1, p1.y, p2.x + lane * p2.w + lw2, p2.y, p2.x + lane * p2.w - lw2, p2.y);
        });
      }
      maxY = p1.y;
    }

    const carsBySeg = new Map<number, { offset: number; color: string; accent: string }[]>();
    [...st.rivals, ...st.traffic].forEach((c) => {
      const idx = ((Math.floor(c.z / SEG_LEN) % nSeg) + nSeg) % nSeg;
      const arr = carsBySeg.get(idx) ?? [];
      arr.push(c);
      carsBySeg.set(idx, arr);
    });
    const coinsBySeg = new Map<number, number[]>();
    st.built.coins.forEach((c) => {
      if (c.got) return;
      const idx = Math.floor(c.z / SEG_LEN) % nSeg;
      const arr = coinsBySeg.get(idx) ?? [];
      arr.push(c.offset);
      coinsBySeg.set(idx, arr);
    });

    const farToNear = [...rows].reverse();
    const bounce = st.speed > 400 ? Math.sin(st.raceTime * 38) * Math.min(3, (st.speed / carMaxSpeed(st.car)) * 3) : 0;
    const shakeX = st.shake > 0.4 ? (Math.random() - 0.5) * st.shake : 0;
    const shakeY = st.shake > 0.4 ? (Math.random() - 0.5) * st.shake : 0;

    return (
      <Svg
        width={winW}
        height={winH}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid slice"
      >
        <Defs>
          <SvgGradient id="raceSky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={t.sky[0]} />
            <Stop offset="0.55" stopColor={t.sky[1]} />
            <Stop offset="1" stopColor={t.sky[2]} />
          </SvgGradient>
          <SvgGradient id="fogGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={t.sky[1]} stopOpacity={0.85} />
            <Stop offset="1" stopColor={t.sky[1]} stopOpacity={0} />
          </SvgGradient>
        </Defs>
        <G transform={`translate(${shakeX} ${shakeY})`}>
          <Rect x={-30} y={-30} width={VIEW_W + 60} height={VIEW_H + 60} fill="url(#raceSky)" />
          {Array.from({ length: 60 }).map((_, i) => (
            <Circle
              key={i}
              cx={(((i * 137 - st.skyOff * 900) % VIEW_W) + VIEW_W) % VIEW_W}
              cy={((i * 61) % 290) + 10}
              r={1.7}
              fill="#fff"
              opacity={0.3 + ((i * 37) % 55) / 90}
            />
          ))}
          <Circle cx={VIEW_W * 0.72 - ((st.skyOff * 260) % 170)} cy={148} r={44} fill={t.sun} opacity={0.92} />
          <Path
            d={mountainPath(st.hillOff * 180, 372)}
            fill={t.mountain}
            opacity={0.8}
          />
          <Path d={mountainPath(st.hillOff * 430, 428)} fill={shade(t.mountain, 16)} />
          <Skyline width={720} baseY={446} seed={6} />
          <Rect x={-30} y={440} width={VIEW_W + 60} height={VIEW_H - 410} fill={t.ground} />

          <Path d={paths.groundA.join('')} fill={t.ground} />
          <Path d={paths.groundB.join('')} fill={t.groundAlt} />
          <Path d={paths.rumbleA.join('')} fill={t.rumbleA} />
          <Path d={paths.rumbleB.join('')} fill={t.rumbleB} />
          <Path d={paths.roadA.join('')} fill={t.roadA} />
          <Path d={paths.roadB.join('')} fill={t.roadB} />
          <Path d={paths.lane.join('')} fill={t.lane} opacity={0.8} />
          <Rect x={0} y={330} width={VIEW_W} height={190} fill="url(#fogGrad)" opacity={0.5} />

          {farToNear.map((row) => {
            const seg = st.built.segments[row.segIndex];
            const unit = row.p1.w;
            return (
              <G key={row.segIndex}>
                {seg.sprites.map((spr, i) => {
                  const sx = row.p1.x + spr.offset * unit;
                  const sy = row.p1.y;
                  if (sy < row.clip - 300) return null;
                  if (spr.kind === 'lamp') {
                    const hgt = unit * 1.18;
                    const lx = sx + (spr.offset < 0 ? unit * 0.26 : -unit * 0.26);
                    return (
                      <G key={i}>
                        <Path
                          d={`M${sx} ${sy}L${sx} ${sy - hgt}L${lx} ${sy - hgt}`}
                          stroke="#1F2937"
                          strokeWidth={Math.max(2, unit * 0.035)}
                          fill="none"
                        />
                        <Circle cx={lx} cy={sy - hgt} r={Math.max(2.5, unit * 0.05)} fill="#E0F2FE" />
                        <Circle cx={lx} cy={sy - hgt} r={Math.max(6, unit * 0.13)} fill="#BAE6FD" opacity={0.22} />
                      </G>
                    );
                  }
                  if (spr.kind === 'billboard') {
                    const bw = unit * 0.98;
                    const bh = unit * 0.54;
                    const by = sy - bh - unit * 0.36;
                    return (
                      <G key={i}>
                        <Rect x={sx - unit * 0.035} y={sy - unit * 0.38} width={unit * 0.07} height={unit * 0.38} fill="#111827" />
                        <Rect x={sx - bw / 2} y={by} width={bw} height={bh} rx={8} fill={COLORS.violet} />
                        <Rect x={sx - bw / 2} y={by} width={bw} height={bh * 0.42} rx={8} fill="#E0409A" opacity={0.75} />
                        {bw > 58 && (
                          <SvgText
                            x={sx}
                            y={by + bh * 0.66}
                            fontSize={bh * 0.34}
                            fontWeight="900"
                            fontStyle="italic"
                            fill="#fff"
                            textAnchor="middle"
                          >
                            AIRA GP
                          </SvgText>
                        )}
                      </G>
                    );
                  }
                  if (spr.kind === 'building') {
                    const bw = unit * 0.88;
                    const bh = unit * 1.6;
                    const wins: React.ReactNode[] = [];
                    const cols = Math.max(2, Math.floor(bw / 24));
                    const rowsW = Math.max(3, Math.floor(bh / 34));
                    for (let r = 0; r < rowsW; r++)
                      for (let c = 0; c < cols; c++)
                        if ((r * 7 + c * 3) % 3 !== 0)
                          wins.push(
                            <Rect
                              key={`${r}-${c}`}
                              x={sx - bw / 2 + 8 + (c * (bw - 16)) / cols}
                              y={sy - bh + 12 + (r * (bh - 24)) / rowsW}
                              width={5}
                              height={7}
                              fill="rgba(253,230,138,0.9)"
                            />
                          );
                    return (
                      <G key={i}>
                        <Rect x={sx - bw / 2} y={sy - bh} width={bw} height={bh} fill="#0D1322" />
                        <Rect x={sx - bw / 2} y={sy - bh} width={bw} height={4} fill={COLORS.teal} />
                        {wins}
                      </G>
                    );
                  }
                  if (spr.kind === 'gantry') {
                    const gw = unit * 2.3;
                    const gh = unit * 0.92;
                    return (
                      <G key={i}>
                        <Rect x={row.p1.x - gw / 2} y={sy - gh} width={unit * 0.07} height={gh} fill="#1F2937" />
                        <Rect x={row.p1.x + gw / 2 - unit * 0.07} y={sy - gh} width={unit * 0.07} height={gh} fill="#1F2937" />
                        <Rect x={row.p1.x - gw / 2} y={sy - gh} width={gw} height={unit * 0.17} rx={6} fill="#10131C" stroke={COLORS.teal} strokeWidth={2} />
                        {gw > 150 && (
                          <SvgText
                            x={row.p1.x}
                            y={sy - gh + unit * 0.125}
                            fontSize={unit * 0.11}
                            fontWeight="900"
                            fontStyle="italic"
                            fill="#fff"
                            textAnchor="middle"
                          >
                            AIRA GP
                          </SvgText>
                        )}
                      </G>
                    );
                  }
                  const hgt = unit * 0.8;
                  return (
                    <G key={i}>
                      <Rect x={sx - unit * 0.03} y={sy - hgt * 0.45} width={unit * 0.06} height={hgt * 0.45} fill="#1F2937" />
                      <Circle cx={sx} cy={sy - hgt} r={unit * 0.3} fill="#0F766E" />
                      <Circle cx={sx - unit * 0.18} cy={sy - hgt * 0.78} r={unit * 0.22} fill="#115E59" />
                      <Circle cx={sx + unit * 0.18} cy={sy - hgt * 0.78} r={unit * 0.22} fill="#14B8A6" opacity={0.85} />
                    </G>
                  );
                })}
                {(coinsBySeg.get(row.segIndex) ?? []).map((off, i) => {
                  const cx = row.p1.x + off * unit;
                  const cy = row.p1.y - unit * 0.15;
                  const r = Math.max(2, unit * 0.088);
                  const squash = Math.abs(Math.cos(st.raceTime * 6 + row.segIndex)) * 0.8 + 0.2;
                  return (
                    <G key={`c${i}`} transform={`translate(${cx} ${cy}) scale(${squash} 1)`}>
                      <Circle cx={0} cy={0} r={r} fill="#F59E0B" />
                      <Circle cx={0} cy={0} r={r * 0.66} fill="#FDE68A" />
                    </G>
                  );
                })}
                {(carsBySeg.get(row.segIndex) ?? []).map((c, i) => {
                  const w = clamp(unit * 0.54, 4, 340);
                  const cx = row.p1.x + c.offset * unit;
                  const cy = row.p1.y - unit * 0.13;
                  if (cy > row.clip + 46) return null;
                  return (
                    <CarRear key={`car${i}`} x={cx} y={cy} w={w} color={c.color} accent={c.accent} />
                  );
                })}
              </G>
            );
          })}

          {/* player */}
          <CarRear
            x={VIEW_W / 2 + st.steer * 20}
            y={VIEW_H - 158 + bounce}
            w={322}
            color={st.car.color}
            accent={st.car.accent}
            tilt={st.steer * 2.6 + (st.drifting ? st.steer * 7 : 0)}
            flame={st.nitroActive}
            brake={inputRef.current.brake}
            glow
          />
          {(st.nitroActive || st.speed > carMaxSpeed(st.car) * 0.94) &&
            Array.from({ length: 14 }).map((_, i) => {
              const sx = (i * 173 + st.raceTime * 900) % VIEW_W;
              const sy = (i * 211 + st.raceTime * 2600) % VIEW_H;
              return (
                <Line
                  key={i}
                  x1={sx}
                  y1={sy}
                  x2={sx}
                  y2={sy + 56}
                  stroke="rgba(186,230,253,0.5)"
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              );
            })}
          {st.particles.map((p, i) => (
            <Circle key={i} cx={p.x} cy={p.y} r={Math.max(1, p.r * p.life)} fill={p.color} opacity={clamp(p.life, 0, 1)} />
          ))}
        </G>
      </Svg>
    );
  };

  function mountainPath(off: number, base: number): string {
    let d = `M-40 ${base}`;
    for (let x = -40; x <= VIEW_W + 40; x += 36) {
      const y =
        base -
        44 -
        Math.abs(Math.sin((x + off) * 0.011)) * 105 -
        Math.abs(Math.cos((x + off) * 0.004)) * 42;
      d += `L${x} ${y.toFixed(1)}`;
    }
    return d + `L${VIEW_W + 40} ${base}Z`;
  }

  const renderRace = () => {
    const st = raceRef.current;
    if (!st) return renderMenu();
    const rank = currentRank(st);
    const kmh = kmhOf(st);
    const speedPct = clamp(st.speed / (carMaxSpeed(st.car) * 1.42), 0, 1);
    const progress = clamp(st.position / st.built.raceDistance, 0, 1);
    const countLabel =
      st.phase === 'countdown' ? (st.countT > 0.3 ? String(Math.ceil(st.countT - 0.3)) : 'GO!') : '';
    return (
      <View
        style={{ flex: 1, backgroundColor: '#000' }}
        onTouchStart={(e) => {
          // drag-steering only from the road area, not the control buttons
          dragRef.current =
            e.nativeEvent.pageY < winH * 0.7 ? { x: e.nativeEvent.pageX } : null;
        }}
        onTouchMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.nativeEvent.pageX - dragRef.current.x;
          inputRef.current.dragSteer = clamp(dx / 46, -1, 1);
          if (Math.abs(dx) > 8) dragRef.current = { x: e.nativeEvent.pageX };
        }}
        onTouchEnd={() => {
          dragRef.current = null;
          inputRef.current.dragSteer = null;
        }}
      >
        {renderRaceScene(st)}

        {/* HUD */}
        <View style={[s.hud, { paddingTop: insets.top + 10 }]} pointerEvents="box-none">
          <View style={s.hudTop}>
            <View style={s.posBox}>
              <Text style={s.posText}>
                {rank}
                <Text style={s.posSmall}> / 8</Text>
              </Text>
              <Text style={s.hudTime}>{fmtTime(st.raceTime)}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={s.hudBtn}
                onPress={() => {
                  const next = !mutedUi;
                  setMuted(next);
                  setMutedUi(next);
                }}
              >
                <Ionicons name={mutedUi ? 'volume-mute' : 'volume-high'} size={18} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity style={s.hudBtn} onPress={togglePause}>
                <Ionicons name="pause" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
          <View style={s.progressWrap}>
            <LinearGradient
              colors={[COLORS.violet, COLORS.teal]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[s.progressFill, { width: `${progress * 100}%` }]}
            />
            {st.rivals.map((r, i) => (
              <View
                key={i}
                style={[
                  s.progressDot,
                  {
                    left: `${clamp(r.progress / st.built.raceDistance, 0, 1) * 100}%`,
                    backgroundColor: r.color,
                  },
                ]}
              />
            ))}
            <View
              style={[
                s.progressDot,
                s.progressMe,
                { left: `${progress * 100}%` },
              ]}
            />
          </View>
          {!!toast && (
            <View style={s.toast}>
              <Text style={s.toastText}>{toast}</Text>
            </View>
          )}
          {st.combo > 1 && (
            <View style={[s.toast, { top: 148, borderColor: 'rgba(245,158,11,0.7)' }]}>
              <Text style={[s.toastText, { color: '#F59E0B' }]}>COMBO x{st.combo}</Text>
            </View>
          )}
        </View>

        {/* coin + nitro + speedometer */}
        <View style={[s.coinHud, { bottom: 196 + insets.bottom }]}>
          <View style={s.coinDot} />
          <Text style={s.coinHudText}>{st.coinsGot}</Text>
        </View>
        <View style={[s.nitroWrap, { bottom: 158 + insets.bottom }]}>
          <Text style={s.nitroLabel}>NITRO</Text>
          <View style={s.nitroBar}>
            <LinearGradient
              colors={[COLORS.teal, COLORS.violet, '#F43F5E']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ height: '100%', width: `${st.nitro}%` }}
            />
          </View>
        </View>
        <View style={[s.speedo, { bottom: 118 + insets.bottom }]}>
          <Svg width={112} height={112} viewBox="0 0 112 112">
            <Circle cx={56} cy={56} r={48} fill="rgba(10,12,18,0.55)" />
            <Circle
              cx={56}
              cy={56}
              r={48}
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth={7}
              strokeDasharray={`${Math.PI * 48 * 1.5} ${Math.PI * 48 * 2}`}
              transform="rotate(135 56 56)"
              strokeLinecap="round"
            />
            <Circle
              cx={56}
              cy={56}
              r={48}
              fill="none"
              stroke={st.nitroActive ? '#F43F5E' : COLORS.teal}
              strokeWidth={7}
              strokeDasharray={`${Math.PI * 48 * 1.5 * speedPct} ${Math.PI * 48 * 2}`}
              transform="rotate(135 56 56)"
              strokeLinecap="round"
            />
          </Svg>
          <View style={s.speedoText}>
            <Text style={s.speedoNum}>{kmh}</Text>
            <Text style={s.speedoUnit}>KM/H</Text>
          </View>
        </View>

        {/* controls */}
        <View style={[s.controls, { bottom: 14 + insets.bottom }]}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable style={s.steerBtn} {...hold('left')}>
              <Ionicons name="chevron-back" size={32} color="#fff" />
            </Pressable>
            <Pressable style={s.steerBtn} {...hold('right')}>
              <Ionicons name="chevron-forward" size={32} color="#fff" />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
            <Pressable style={s.brakeBtn} {...hold('brake')}>
              <Text style={s.brakeText}>BRAKE</Text>
            </Pressable>
            <Pressable {...hold('nitro')}>
              <LinearGradient colors={['#5EEAD4', '#0F766E']} style={s.nitroBtn}>
                <Ionicons name="flame" size={26} color="#04211C" />
                <Text style={s.nitroBtnText}>NITRO</Text>
              </LinearGradient>
            </Pressable>
          </View>
        </View>

        {!!countLabel && (
          <View style={s.countWrap} pointerEvents="none">
            <Text style={[s.countText, countLabel === 'GO!' && { color: COLORS.teal }]}>
              {countLabel}
            </Text>
            {st.phase === 'countdown' && (
              <Text style={s.countSub}>GO se pehle NITRO = Perfect Start</Text>
            )}
          </View>
        )}

        {paused && (
          <View style={s.modalWrap}>
            <View style={s.modalCard}>
              <Text style={s.modalTitle}>Paused</Text>
              <Text style={s.modalSub}>Race ruki hui hai. Saans lo, phir full speed.</Text>
              <TouchableOpacity activeOpacity={0.88} onPress={togglePause}>
                <LinearGradient colors={[COLORS.violet, COLORS.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.bigBtn}>
                  <Text style={s.bigBtnText}>Resume</Text>
                </LinearGradient>
              </TouchableOpacity>
              <TouchableOpacity style={s.ghostBtn} activeOpacity={0.85} onPress={startRace}>
                <Text style={s.ghostBtnText}>Restart Race</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.ghostBtn} activeOpacity={0.85} onPress={() => quitRace('menu')}>
                <Text style={s.ghostBtnText}>Quit to Menu</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {result && (
          <View style={s.modalWrap}>
            <View style={s.modalCard}>
              <Text style={s.finishLabel}>FINISH</Text>
              <Text style={s.resultPos}>
                {result.rank}
                {['st', 'nd', 'rd'][result.rank - 1] ?? 'th'}
              </Text>
              <Text style={s.modalSub}>
                {result.rank === 1
                  ? 'Champion drive! Trophy tumhari.'
                  : result.rank <= 3
                    ? 'Podium finish! Kya race thi.'
                    : 'Race complete. Agli baar podium pakka.'}
              </Text>
              <View style={s.rewardGrid}>
                {[
                  ['TIME', fmtTime(result.time), '#fff'],
                  ['TOP SPEED', `${result.topKmh} km/h`, '#fff'],
                  ['COINS', `+${result.coins}`, '#F59E0B'],
                  ['SCORE', result.score.toLocaleString(), '#9C82FF'],
                ].map(([k, v, col]) => (
                  <View key={k} style={s.rewardCard}>
                    <Text style={s.statLabel}>{k}</Text>
                    <Text style={[s.rewardValue, { color: col }]}>{v}</Text>
                  </View>
                ))}
              </View>
              <TouchableOpacity activeOpacity={0.88} onPress={startRace}>
                <LinearGradient colors={[COLORS.violet, COLORS.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.bigBtn}>
                  <Ionicons name="refresh" size={19} color="#fff" />
                  <Text style={s.bigBtnText}>Race Again</Text>
                </LinearGradient>
              </TouchableOpacity>
              <TouchableOpacity style={s.ghostBtn} activeOpacity={0.85} onPress={() => quitRace('garage')}>
                <Text style={s.ghostBtnText}>Garage</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.ghostBtn} activeOpacity={0.85} onPress={() => quitRace('menu')}>
                <Text style={s.ghostBtnText}>Main Menu</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.ink900 }}>
      {screen === 'menu' && renderMenu()}
      {screen === 'garage' && renderGarage()}
      {screen === 'track' && renderTrack()}
      {screen === 'race' && renderRace()}
    </View>
  );
}

const s = StyleSheet.create({
  hero: { paddingHorizontal: 16, paddingBottom: 6 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  iconBtn: {
    width: 38, height: 38, borderRadius: 13, backgroundColor: 'rgba(22,26,38,0.9)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center', justifyContent: 'center',
  },
  topTitle: { color: '#fff', fontFamily: FONTS.displayBold, fontSize: 16 },
  topSub: { color: COLORS.mist, fontFamily: FONTS.body, fontSize: 11.5, marginTop: 1 },
  wallet: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(22,26,38,0.92)', borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.45)', paddingHorizontal: 11, paddingVertical: 7,
    borderRadius: 999,
  },
  coinDot: { width: 15, height: 15, borderRadius: 8, backgroundColor: '#F59E0B', borderWidth: 2, borderColor: '#FDE68A' },
  walletText: { color: '#F59E0B', fontFamily: FONTS.displayBold, fontSize: 13.5 },
  gameTitle: {
    textAlign: 'center', fontFamily: FONTS.displayBold, fontSize: 56,
    fontStyle: 'italic', letterSpacing: 1, marginTop: 8, lineHeight: 60,
  },
  tagline: {
    textAlign: 'center', color: COLORS.mistLight, fontFamily: FONTS.bodySemiBold,
    fontSize: 11.5, letterSpacing: 3, marginBottom: 14,
  },
  body: { paddingHorizontal: 16, paddingTop: 14, gap: 12 },
  raceBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    borderRadius: 19, paddingVertical: 15, paddingHorizontal: 18,
  },
  playCircle: {
    width: 46, height: 46, borderRadius: 23, borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.75)', alignItems: 'center', justifyContent: 'center',
  },
  raceBtnText: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 27, letterSpacing: 1.5, lineHeight: 30 },
  raceBtnSub: { color: 'rgba(255,255,255,0.85)', fontFamily: FONTS.bodyMedium, fontSize: 11.5 },
  menuGrid: { flexDirection: 'row', gap: 11 },
  menuCard: {
    flex: 1, backgroundColor: COLORS.ink800, borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)', borderRadius: 18, padding: 11,
  },
  menuCardTitle: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 15, marginTop: 7, letterSpacing: 0.6 },
  menuCardSub: { color: COLORS.mist, fontFamily: FONTS.body, fontSize: 11.5, marginTop: 2 },
  statsRow: { flexDirection: 'row', gap: 9 },
  statCard: {
    flex: 1, backgroundColor: COLORS.ink800, borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)', borderRadius: 15, paddingVertical: 10,
    alignItems: 'center',
  },
  statLabel: { color: COLORS.mist, fontFamily: FONTS.bodySemiBold, fontSize: 9, letterSpacing: 1.3 },
  statValue: { color: '#fff', fontFamily: FONTS.displayBold, fontSize: 17, marginTop: 2 },
  hint: { color: COLORS.mist, fontFamily: FONTS.body, fontSize: 11.5, textAlign: 'center', lineHeight: 17 },
  showroom: {
    backgroundColor: COLORS.ink800, borderWidth: 1, borderColor: 'rgba(124,92,255,0.35)',
    borderRadius: 22, padding: 12,
  },
  carNameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, marginBottom: 4 },
  carTier: { color: COLORS.teal, fontFamily: FONTS.bodySemiBold, fontSize: 10.5, letterSpacing: 2 },
  carName: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 25, lineHeight: 29 },
  pricePill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(245,158,11,0.14)',
    borderWidth: 1, borderColor: 'rgba(245,158,11,0.5)', borderRadius: 999,
    paddingHorizontal: 11, paddingVertical: 6,
  },
  priceText: { color: '#F59E0B', fontFamily: FONTS.displayBold, fontSize: 14 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 8 },
  barLabel: { width: 66, color: COLORS.mist, fontFamily: FONTS.bodySemiBold, fontSize: 10.5, letterSpacing: 0.8 },
  barTrack: { flex: 1, height: 7, borderRadius: 99, backgroundColor: COLORS.ink600, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 99 },
  barValue: { width: 28, textAlign: 'right', color: '#fff', fontFamily: FONTS.displayBold, fontSize: 13 },
  thumbRow: { flexDirection: 'row', gap: 10 },
  thumb: {
    flex: 1, backgroundColor: COLORS.ink800, borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.08)', borderRadius: 16, padding: 8, alignItems: 'center',
  },
  thumbSel: { borderColor: COLORS.teal },
  thumbName: { color: '#fff', fontFamily: FONTS.bodySemiBold, fontSize: 11, textAlign: 'center', marginTop: 2 },
  thumbSub: { color: COLORS.mist, fontFamily: FONTS.bodySemiBold, fontSize: 9.5, letterSpacing: 0.8, marginTop: 2 },
  bigBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9,
    borderRadius: 16, paddingVertical: 15,
  },
  bigBtnText: { color: '#fff', fontFamily: FONTS.displayBold, fontSize: 15.5, letterSpacing: 0.4 },
  ghostBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 16, paddingVertical: 14, backgroundColor: COLORS.ink700,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)', marginTop: 9,
  },
  ghostBtnText: { color: '#fff', fontFamily: FONTS.bodySemiBold, fontSize: 14 },
  inlineToast: { color: COLORS.teal, fontFamily: FONTS.bodySemiBold, fontSize: 13, textAlign: 'center' },
  trackCard: {
    backgroundColor: COLORS.ink800, borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.08)', borderRadius: 20, padding: 9,
  },
  trackCardSel: { borderColor: COLORS.teal },
  trackMeta: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 7, paddingTop: 10, paddingBottom: 4 },
  trackName: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 18 },
  trackDesc: { color: COLORS.mist, fontFamily: FONTS.body, fontSize: 12, marginTop: 2, lineHeight: 16 },
  hud: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13 },
  hudTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  posBox: {
    backgroundColor: 'rgba(10,12,18,0.62)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)', borderRadius: 16,
    paddingHorizontal: 13, paddingVertical: 6,
  },
  posText: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 27, lineHeight: 30 },
  posSmall: { color: COLORS.mist, fontSize: 14 },
  hudTime: { color: COLORS.mistLight, fontFamily: FONTS.bodySemiBold, fontSize: 11 },
  hudBtn: {
    width: 40, height: 40, borderRadius: 13, backgroundColor: 'rgba(10,12,18,0.62)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
  progressWrap: {
    marginTop: 10, height: 9, borderRadius: 99, position: 'relative',
    backgroundColor: 'rgba(10,12,18,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)',
  },
  progressFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 99 },
  progressDot: {
    position: 'absolute', top: '50%', width: 11, height: 11, borderRadius: 6,
    borderWidth: 2, borderColor: '#fff', marginLeft: -5, marginTop: -5,
  },
  progressMe: { width: 14, height: 14, borderRadius: 7, backgroundColor: COLORS.teal, marginLeft: -7, marginTop: -7 },
  toast: {
    position: 'absolute', top: 104, alignSelf: 'center',
    backgroundColor: 'rgba(10,12,18,0.8)', borderWidth: 1,
    borderColor: 'rgba(34,211,184,0.6)', borderRadius: 999,
    paddingHorizontal: 15, paddingVertical: 7,
  },
  toastText: { color: COLORS.teal, fontFamily: FONTS.bodySemiBold, fontSize: 13.5 },
  coinHud: {
    position: 'absolute', left: 14, flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  coinHudText: { color: '#F59E0B', fontFamily: FONTS.displayBold, fontSize: 17 },
  nitroWrap: { position: 'absolute', left: 14, width: 122 },
  nitroLabel: { color: COLORS.teal, fontFamily: FONTS.bodySemiBold, fontSize: 9.5, letterSpacing: 2 },
  nitroBar: {
    height: 9, borderRadius: 99, overflow: 'hidden', marginTop: 3,
    backgroundColor: 'rgba(10,12,18,0.65)', borderWidth: 1, borderColor: 'rgba(34,211,184,0.55)',
  },
  speedo: { position: 'absolute', right: 12, width: 112, height: 112 },
  speedoText: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  speedoNum: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 33, lineHeight: 35 },
  speedoUnit: { color: COLORS.mist, fontFamily: FONTS.bodySemiBold, fontSize: 9.5, letterSpacing: 1.4 },
  controls: {
    position: 'absolute', left: 0, right: 0, paddingHorizontal: 14,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end',
  },
  steerBtn: {
    width: 68, height: 68, borderRadius: 21, backgroundColor: 'rgba(16,19,28,0.66)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  brakeBtn: {
    width: 60, height: 60, borderRadius: 18, backgroundColor: 'rgba(16,19,28,0.66)',
    borderWidth: 1, borderColor: 'rgba(252,165,165,0.45)',
    alignItems: 'center', justifyContent: 'center',
  },
  brakeText: { color: '#FCA5A5', fontFamily: FONTS.displayBold, fontSize: 11, letterSpacing: 0.6 },
  nitroBtn: {
    width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: 'rgba(94,234,212,0.85)',
  },
  nitroBtnText: { color: '#04211C', fontFamily: FONTS.displayBold, fontSize: 11.5, letterSpacing: 0.8 },
  countWrap: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center',
  },
  countText: {
    color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 104,
    textShadowColor: COLORS.violet, textShadowRadius: 34, textShadowOffset: { width: 0, height: 0 },
  },
  countSub: { color: '#fff', fontFamily: FONTS.bodySemiBold, fontSize: 13.5, marginTop: 6 },
  modalWrap: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(6,7,12,0.78)',
    alignItems: 'center', justifyContent: 'center', padding: 22,
  },
  modalCard: {
    width: '100%', backgroundColor: COLORS.ink800, borderWidth: 1,
    borderColor: 'rgba(124,92,255,0.45)', borderRadius: 24, padding: 22,
  },
  modalTitle: { color: '#fff', fontFamily: FONTS.displayBold, fontStyle: 'italic', fontSize: 27, textAlign: 'center' },
  modalSub: { color: COLORS.mist, fontFamily: FONTS.body, fontSize: 13, textAlign: 'center', marginTop: 5, marginBottom: 16, lineHeight: 18 },
  finishLabel: { color: COLORS.mist, fontFamily: FONTS.bodySemiBold, fontSize: 11, letterSpacing: 3, textAlign: 'center' },
  resultPos: {
    color: '#F59E0B', fontFamily: FONTS.displayBold, fontStyle: 'italic',
    fontSize: 66, lineHeight: 70, textAlign: 'center',
  },
  rewardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 16 },
  rewardCard: {
    flexBasis: '47%', flexGrow: 1, backgroundColor: COLORS.ink700,
    borderRadius: 15, paddingVertical: 11, alignItems: 'center',
  },
  rewardValue: { fontFamily: FONTS.displayBold, fontSize: 17, marginTop: 2 },
});
