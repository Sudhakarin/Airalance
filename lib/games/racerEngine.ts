// lib/games/racerEngine.ts
// AIRA GP — pure race logic (no React Native imports, unit-testable in node).
//
// Pseudo-3D segment racer in the classic OutRun/Asphalt-mobile mould:
// the road is a list of segments with curve + elevation; the camera projects
// them each frame. On top of that: 7 rival racers with lane-changing AI,
// slow traffic, drift (brake + steer) that charges nitro, slipstream boost,
// near-miss combos, perfect-start timing, coins and rubber-banding that is
// deliberately gentle so skill still decides the result.

export const VIEW_W = 720;
export const VIEW_H = 980;
export const SEG_LEN = 200;
export const RUMBLE = 3;
export const ROAD_W = 2100;
export const CAM_H = 1150;
export const CAM_D = 0.84;
export const PLAYER_Z = CAM_H * CAM_D;
export const DRAW_DIST = 150;
export const LANES = [-0.66, 0, 0.66];

export const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ---------------- Cars & tracks ---------------- */

export type CarDef = {
  id: string;
  name: string;
  tier: string;
  color: string;
  accent: string;
  speed: number; // 0..100
  accel: number;
  nitro: number;
  handling: number;
  price: number;
};

export const CARS: CarDef[] = [
  {
    id: 'phantom',
    name: 'Violet Phantom',
    tier: 'TIER B',
    color: '#7C5CFF',
    accent: '#22D3B8',
    speed: 80,
    accel: 76,
    nitro: 78,
    handling: 82,
    price: 0,
  },
  {
    id: 'falcon',
    name: 'Teal Falcon',
    tier: 'TIER A',
    color: '#0EA5A4',
    accent: '#FDE68A',
    speed: 87,
    accel: 84,
    nitro: 74,
    handling: 88,
    price: 600,
  },
  {
    id: 'viper',
    name: 'Crimson Viper',
    tier: 'TIER S',
    color: '#E11D48',
    accent: '#F59E0B',
    speed: 94,
    accel: 90,
    nitro: 92,
    handling: 84,
    price: 1600,
  },
];

export type TrackDef = {
  id: string;
  name: string;
  desc: string;
  lengthScale: number;
  sky: [string, string, string];
  sun: string;
  mountain: string;
  ground: string;
  groundAlt: string;
  roadA: string;
  roadB: string;
  rumbleA: string;
  rumbleB: string;
  lane: string;
  fog: string; // rgba prefix, alpha appended by renderer
  recipe: [number, number, number][]; // [curve, hill, lengthScale]
};

export const TRACKS: TrackDef[] = [
  {
    id: 'city',
    name: 'Neon City',
    desc: 'Raat ki neon galiyan, tez curves aur sheher ki roshni.',
    lengthScale: 1,
    sky: ['#120E2E', '#3B1470', '#7C2D6B'],
    sun: '#F43F5E',
    mountain: '#1D1438',
    ground: '#0B0E1A',
    groundAlt: '#0E1220',
    roadA: '#252B3D',
    roadB: '#202636',
    rumbleA: '#7C5CFF',
    rumbleB: '#E8E9ED',
    lane: '#E8E9ED',
    fog: 'rgba(59,20,112,',
    recipe: [
      [0, 0, 1], [2.2, 10, 1], [-3.4, -6, 1], [0, 16, 0.9], [4.6, -12, 1.15],
      [-2.4, 4, 1], [0, -14, 0.85], [-5.2, 8, 1.2], [3.2, 18, 1], [0, -20, 0.95],
      [1.6, 0, 1],
    ],
  },
  {
    id: 'sunset',
    name: 'Sunset Highway',
    desc: 'Doobta suraj, lambe straights aur pahadi mod.',
    lengthScale: 1.15,
    sky: ['#2B1055', '#93336B', '#F59E0B'],
    sun: '#FDE68A',
    mountain: '#3B1D4E',
    ground: '#170F26',
    groundAlt: '#1C1330',
    roadA: '#2C263C',
    roadB: '#272136',
    rumbleA: '#F43F5E',
    rumbleB: '#FFF7ED',
    lane: '#FDE68A',
    fog: 'rgba(147,51,107,',
    recipe: [
      [0, 0, 1.1], [1.6, 14, 1.1], [-2.2, -8, 1], [0, 22, 1], [3.4, -16, 1.2],
      [-4.4, 6, 1.1], [0, -18, 0.9], [5.4, 10, 1.25], [-3, 20, 1], [0, -22, 1],
      [2.4, 4, 1.1], [0, 0, 1],
    ],
  },
  {
    id: 'midnight',
    name: 'Midnight GP',
    desc: 'Sabse lamba aur mushkil track. Sirf champions ke liye.',
    lengthScale: 1.35,
    sky: ['#020617', '#0B1B3A', '#123B5C'],
    sun: '#BAE6FD',
    mountain: '#0A1628',
    ground: '#050A14',
    groundAlt: '#081120',
    roadA: '#1D2639',
    roadB: '#182134',
    rumbleA: '#22D3B8',
    rumbleB: '#0F172A',
    lane: '#BAE6FD',
    fog: 'rgba(11,27,58,',
    recipe: [
      [0, 0, 1], [3, 8, 1], [-4.6, -4, 1.1], [0, 18, 0.9], [5.8, -14, 1.25],
      [-3.2, 6, 1], [0, -16, 0.9], [-6, 10, 1.3], [4.4, 20, 1.1], [0, -24, 1],
      [5.2, 6, 1.15], [-4, -10, 1], [0, 12, 0.95], [2, 0, 1],
    ],
  },
];

/* ---------------- Track building ---------------- */

export type SpriteKind = 'lamp' | 'billboard' | 'building' | 'tree' | 'gantry';
export type RoadSprite = { kind: SpriteKind; offset: number };

export type Segment = {
  index: number;
  curve: number;
  y1: number;
  y2: number;
  z1: number;
  z2: number;
  alt: boolean;
  sprites: RoadSprite[];
};

export type BuiltTrack = {
  segments: Segment[];
  trackLength: number;
  raceDistance: number;
  coins: RoadCoin[];
};

export type RoadCoin = { z: number; offset: number; got: boolean };

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildTrack(track: TrackDef, seed = 7): BuiltTrack {
  const rand = mulberry(seed * 9973 + track.id.length * 131);
  const segments: Segment[] = [];
  const lastY = () => (segments.length ? segments[segments.length - 1].y2 : 0);

  const addSegment = (curve: number, y: number) => {
    const n = segments.length;
    segments.push({
      index: n,
      curve,
      y1: lastY(),
      y2: y,
      z1: n * SEG_LEN,
      z2: (n + 1) * SEG_LEN,
      alt: Math.floor(n / RUMBLE) % 2 === 1,
      sprites: [],
    });
  };
  const addRoad = (enter: number, hold: number, leave: number, curve: number, hill: number) => {
    const startY = lastY();
    const endY = startY + hill * SEG_LEN;
    const total = enter + hold + leave;
    for (let n = 0; n < enter; n++)
      addSegment(curve * (n / enter), lerp(startY, endY, n / total));
    for (let n = 0; n < hold; n++)
      addSegment(curve, lerp(startY, endY, (enter + n) / total));
    for (let n = 0; n < leave; n++)
      addSegment(curve * (1 - n / leave), lerp(startY, endY, (enter + hold + n) / total));
  };

  track.recipe.forEach(([curve, hill, len]) => {
    const base = Math.round(76 * len * track.lengthScale);
    addRoad(base, base, base, curve, hill);
  });
  // start/finish straight is flat and straight
  for (let i = 0; i < 16 && i < segments.length; i++) segments[i].curve = 0;

  const trackLength = segments.length * SEG_LEN;
  const coins: RoadCoin[] = [];
  segments.forEach((s, i) => {
    if (i % 9 === 0) s.sprites.push({ kind: 'lamp', offset: -1.3 });
    if (i % 9 === 4) s.sprites.push({ kind: 'lamp', offset: 1.3 });
    if (i % 17 === 6) s.sprites.push({ kind: 'billboard', offset: -1.95 });
    if (i % 23 === 11) s.sprites.push({ kind: 'building', offset: 2.2 });
    if (i % 13 === 3) s.sprites.push({ kind: 'tree', offset: 1.58 });
    if (i % 19 === 8) s.sprites.push({ kind: 'tree', offset: -1.58 });
    if (i > 0 && i % 90 === 0) s.sprites.push({ kind: 'gantry', offset: 0 });
    if (i > 42 && i % 95 === 0) {
      const lane = LANES[Math.floor(rand() * 3)];
      for (let k = 0; k < 3; k++)
        coins.push({ z: (i + k * 2) * SEG_LEN, offset: lane, got: false });
    }
  });

  return {
    segments,
    trackLength,
    raceDistance: trackLength * 0.94,
    coins,
  };
}

/* ---------------- Racers ---------------- */

export type Racer = {
  name: string;
  color: string;
  accent: string;
  z: number;
  progress: number;
  offset: number;
  targetOffset: number;
  speed: number;
  topSpeed: number;
  skill: number;
  wobble: number;
  nearArmed: boolean;
  finished: boolean;
};

export type TrafficCar = {
  z: number;
  offset: number;
  speed: number;
  color: string;
  accent: string;
  nearArmed: boolean;
};

export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  r: number;
};

export type RacePhase = 'countdown' | 'racing' | 'finished';

export type RaceEvent =
  | { type: 'beep'; n: number }
  | { type: 'go'; perfect: boolean }
  | { type: 'coin' }
  | { type: 'nearMiss'; combo: number; points: number }
  | { type: 'crash' }
  | { type: 'driftStart' }
  | { type: 'driftEnd'; points: number }
  | { type: 'slipstream' }
  | { type: 'overtake'; rank: number }
  | { type: 'finish'; rank: number };

export type RaceInput = {
  left: boolean;
  right: boolean;
  brake: boolean;
  nitro: boolean;
  /** -1..1 from drag steering; null when not dragging */
  dragSteer: number | null;
};

export type RaceState = {
  car: CarDef;
  track: TrackDef;
  built: BuiltTrack;
  phase: RacePhase;
  countT: number;
  lastCount: number;
  perfectArmed: boolean;
  position: number;
  playerX: number;
  steer: number;
  speed: number;
  drifting: boolean;
  driftTime: number;
  nitro: number;
  nitroActive: boolean;
  slipCharge: number;
  slipBoostT: number;
  combo: number;
  comboT: number;
  score: number;
  coinsGot: number;
  raceTime: number;
  topKmh: number;
  rank: number;
  shake: number;
  skyOff: number;
  hillOff: number;
  crashCooldown: number;
  rivals: Racer[];
  traffic: TrafficCar[];
  particles: Particle[];
  rand: () => number;
};

const RIVAL_NAMES = ['Viper', 'Ghost', 'Nova', 'Blaze', 'Echo', 'Rogue', 'Titan'];
const RIVAL_COLORS = ['#E11D48', '#94A3B8', '#3B82F6', '#F59E0B', '#EC4899', '#22D3B8', '#EAB308'];
const TRAFFIC_COLORS = ['#64748B', '#F59E0B', '#3B82F6', '#EC4899', '#94A3B8', '#A78BFA'];

export const carMaxSpeed = (car: CarDef) => 11200 + (car.speed - 75) * 115;
export const carAccel = (car: CarDef) => 3000 + (car.accel - 70) * 85;
export const carTopKmh = (car: CarDef) => 296 + car.speed * 0.55;

export function createRace(car: CarDef, track: TrackDef, seed = 7): RaceState {
  const rand = mulberry(seed * 7919 + 13);
  const built = buildTrack(track, seed);
  const baseTop = carMaxSpeed(car);
  const rivals: Racer[] = RIVAL_NAMES.map((name, i) => ({
    name,
    color: RIVAL_COLORS[i],
    accent: '#E8E9ED',
    z: 2800 + i * 1600,
    progress: 2800 + i * 1600,
    offset: [-0.66, 0.66, 0, -0.66, 0.66, 0, -0.4][i],
    targetOffset: [-0.66, 0.66, 0, -0.66, 0.66, 0, -0.4][i],
    speed: 0,
    topSpeed: baseTop * (0.815 + rand() * 0.09),
    skill: 0.75 + rand() * 0.25,
    wobble: rand() * 10,
    nearArmed: true,
    finished: false,
  }));
  const traffic: TrafficCar[] = [];
  for (let i = 0; i < 24; i++) {
    traffic.push({
      z: 20000 + rand() * Math.max(10000, built.trackLength - 30000),
      offset: LANES[Math.floor(rand() * 3)],
      speed: baseTop * (0.32 + rand() * 0.15),
      color: TRAFFIC_COLORS[i % TRAFFIC_COLORS.length],
      accent: '#E8E9ED',
      nearArmed: true,
    });
  }
  return {
    car,
    track,
    built,
    phase: 'countdown',
    countT: 3.3,
    lastCount: 4,
    perfectArmed: false,
    position: 0,
    playerX: 0,
    steer: 0,
    speed: 0,
    drifting: false,
    driftTime: 0,
    nitro: 55,
    nitroActive: false,
    slipCharge: 0,
    slipBoostT: 0,
    combo: 0,
    comboT: 0,
    score: 0,
    coinsGot: 0,
    raceTime: 0,
    topKmh: 0,
    rank: 8,
    shake: 0,
    skyOff: 0,
    hillOff: 0,
    crashCooldown: 0,
    rivals,
    traffic,
    particles: [],
    rand,
  };
}

export function findSegment(built: BuiltTrack, z: number): Segment {
  const n = built.segments.length;
  return built.segments[((Math.floor(z / SEG_LEN) % n) + n) % n];
}

export function currentRank(st: RaceState): number {
  return 1 + st.rivals.filter((r) => r.progress > st.position).length;
}

export function kmhOf(st: RaceState): number {
  // speed cap with nitro is 1.42x base max; map that to the car's top km/h
  const pct = st.speed / (carMaxSpeed(st.car) * 1.42);
  return Math.round(pct * carTopKmh(st.car));
}

function burst(st: RaceState, x: number, y: number, color: string, n: number, power = 7) {
  for (let i = 0; i < n; i++) {
    st.particles.push({
      x,
      y,
      vx: (st.rand() - 0.5) * power * 2,
      vy: (st.rand() - 0.5) * power * 2 - 2,
      life: 0.55 + st.rand() * 0.45,
      color,
      r: 3 + st.rand() * 4,
    });
  }
}

/** Signed distance from player to a car, wrapped around the loop. */
function relDz(st: RaceState, z: number): number {
  const L = st.built.trackLength;
  let dz = z - (st.position + PLAYER_Z);
  dz = ((dz % L) + L) % L;
  if (dz > L / 2) dz -= L;
  return dz;
}

/* ---------------- Step ---------------- */

export function stepRace(st: RaceState, input: RaceInput, dt: number): RaceEvent[] {
  const events: RaceEvent[] = [];
  dt = clamp(dt, 0, 0.033);
  const maxSp = carMaxSpeed(st.car);
  const playerSeg = findSegment(st.built, st.position + PLAYER_Z);

  if (st.phase === 'countdown') {
    st.countT -= dt;
    const n = Math.ceil(st.countT - 0.3);
    if (n !== st.lastCount && n >= 1 && n <= 3) {
      st.lastCount = n;
      events.push({ type: 'beep', n });
    }
    // Perfect start: hit nitro in the last beat before GO.
    if (input.nitro && st.countT < 0.55 && st.countT > -0.1) st.perfectArmed = true;
    if (st.countT <= 0) {
      st.phase = 'racing';
      if (st.perfectArmed) {
        st.speed = maxSp * 0.34;
        st.nitro = Math.min(100, st.nitro + 18);
      }
      events.push({ type: 'go', perfect: st.perfectArmed });
    }
    return events;
  }
  if (st.phase !== 'racing') return events;

  st.raceTime += dt;
  st.crashCooldown = Math.max(0, st.crashCooldown - dt);
  if (st.comboT > 0) {
    st.comboT -= dt;
    if (st.comboT <= 0) st.combo = 0;
  }

  /* steering — smooth angle, speed-sensitive, drag overrides buttons */
  let steerInput = 0;
  if (input.left) steerInput -= 1;
  if (input.right) steerInput += 1;
  if (input.dragSteer !== null) steerInput = clamp(input.dragSteer, -1, 1);
  const steerRate = 7.5;
  st.steer += clamp(steerInput - st.steer, -steerRate * dt, steerRate * dt);
  const speedPct = st.speed / maxSp;

  /* drift: brake + hard steer at speed */
  const wantDrift =
    input.brake && Math.abs(st.steer) > 0.55 && st.speed > maxSp * 0.52;
  if (wantDrift && !st.drifting) {
    st.drifting = true;
    st.driftTime = 0;
    events.push({ type: 'driftStart' });
  }
  if (st.drifting) {
    st.driftTime += dt;
    st.nitro = Math.min(100, st.nitro + dt * 17);
    st.score += dt * 130;
    // tyre smoke
    for (let i = 0; i < 2; i++) {
      st.particles.push({
        x: VIEW_W / 2 + (st.rand() - 0.5) * 230 - st.steer * 90,
        y: VIEW_H - 128 + st.rand() * 26,
        vx: -st.steer * 130 + (st.rand() - 0.5) * 60,
        vy: 40 + st.rand() * 70,
        life: 0.65,
        color: 'rgba(203,213,225,0.55)',
        r: 9 + st.rand() * 13,
      });
    }
    if (!wantDrift || st.speed < maxSp * 0.34) {
      st.drifting = false;
      const pts = Math.round(st.driftTime * 160);
      if (pts >= 60) events.push({ type: 'driftEnd', points: pts });
      st.driftTime = 0;
    }
  }

  const latSpeed =
    (1.55 + speedPct * 1.5) * (0.72 + st.car.handling / 260) * (st.drifting ? 1.55 : 1);
  st.playerX += st.steer * latSpeed * dt;
  // centrifugal force pushes the car out of curves; drift counters it
  st.playerX -= speedPct * playerSeg.curve * 0.30 * dt * (st.drifting ? 0.45 : 1);
  st.playerX = clamp(st.playerX, -2.15, 2.15);

  /* longitudinal physics */
  const wasNitro = st.nitroActive;
  st.nitroActive = input.nitro && st.nitro > 0 && st.speed > 700;
  if (st.nitroActive) {
    st.nitro = Math.max(0, st.nitro - dt * (31 - st.car.nitro * 0.1));
    st.shake = Math.max(st.shake, 2.0);
  } else {
    st.nitro = Math.min(100, st.nitro + dt * 3.1);
  }
  void wasNitro;
  st.slipBoostT = Math.max(0, st.slipBoostT - dt);
  const cap =
    maxSp *
    (st.nitroActive ? 1.42 : 1) *
    (st.slipBoostT > 0 ? 1.14 : 1);
  if (input.brake && !st.drifting) {
    st.speed -= 9800 * dt;
  } else {
    const headroom = clamp(1 - st.speed / (cap * 1.06), 0, 1);
    st.speed += carAccel(st.car) * Math.pow(headroom, 0.72) * (st.nitroActive ? 1.85 : 1) * dt;
    if (st.drifting) st.speed -= 1500 * dt;
  }
  const offRoad = Math.abs(st.playerX) > 1;
  if (offRoad) {
    if (st.speed > 3300) st.speed -= 6400 * dt;
    st.shake = Math.max(st.shake, 3.4);
    if (st.rand() < 0.6) {
      st.particles.push({
        x: VIEW_W / 2 + (st.rand() - 0.5) * 260,
        y: VIEW_H - 118,
        vx: (st.rand() - 0.5) * 90,
        vy: -st.rand() * 90,
        life: 0.5,
        color: 'rgba(167,139,250,0.6)',
        r: 5,
      });
    }
  }
  st.speed = clamp(st.speed, 0, cap);
  st.position += st.speed * dt;
  st.score += st.speed * dt * 0.0042 * (st.nitroActive ? 2 : 1);
  st.topKmh = Math.max(st.topKmh, kmhOf(st));
  st.skyOff += playerSeg.curve * speedPct * dt * 0.55;
  st.hillOff += playerSeg.curve * speedPct * dt * 1.15;
  st.shake *= Math.pow(0.02, dt); // fast decay

  /* rivals AI */
  const aheadCurve = Math.abs(findSegment(st.built, st.position + PLAYER_Z + 2600).curve);
  st.rivals.forEach((r) => {
    const rubber = clamp((st.position - r.progress) / 110000, -0.04, 0.05);
    const curveSlow = 1 - clamp(Math.abs(findSegment(st.built, r.z + 2200).curve) * 0.016, 0, 0.13) * (1.15 - r.skill * 0.4);
    const target = r.topSpeed * (1 + rubber) * curveSlow;
    const rate = r.speed < target ? 0.34 + r.skill * 0.3 : 1.7;
    r.speed += (target - r.speed) * Math.min(1, dt * rate);
    r.z += r.speed * dt;
    r.progress += r.speed * dt;
    if (r.progress >= st.built.raceDistance) r.finished = true;

    // lane choice: avoid slower cars ahead, otherwise drift between lanes
    let desired = r.targetOffset;
    const blockers = [...st.traffic, ...st.rivals.filter((o) => o !== r)];
    for (const b of blockers) {
      let dz = b.z - r.z;
      const L = st.built.trackLength;
      dz = ((dz % L) + L) % L;
      if (dz > 0 && dz < 2700 && Math.abs(b.offset - r.offset) < 0.5) {
        desired = b.offset <= 0 ? 0.66 : -0.66;
        if (Math.abs(desired - b.offset) < 0.5) desired = 0;
        break;
      }
    }
    if (desired === r.targetOffset && st.rand() < dt * 0.07) {
      desired = LANES[Math.floor(st.rand() * 3)];
    }
    r.targetOffset = desired;
    r.offset += clamp(r.targetOffset - r.offset, -dt * 0.85, dt * 0.85);
    r.offset = clamp(r.offset + Math.sin(st.raceTime * 0.7 + r.wobble) * dt * 0.03, -0.78, 0.78);
  });
  void aheadCurve;

  st.traffic.forEach((c) => {
    c.z += c.speed * dt;
  });

  /* slipstream: sit behind a rival to charge a boost */
  let slipping = false;
  for (const r of st.rivals) {
    const dz = relDz(st, r.z);
    if (dz > 650 && dz < 2400 && Math.abs(r.offset - st.playerX) < 0.36 && st.speed > maxSp * 0.55) {
      slipping = true;
      break;
    }
  }
  if (slipping) {
    st.slipCharge += dt;
    if (st.slipCharge >= 1.15) {
      st.slipCharge = 0;
      st.slipBoostT = 1.6;
      st.nitro = Math.min(100, st.nitro + 12);
      st.score += 120;
      events.push({ type: 'slipstream' });
    }
  } else {
    st.slipCharge = Math.max(0, st.slipCharge - dt * 1.6);
  }

  /* collisions + near miss */
  const all: { z: number; offset: number; speed: number; nearArmed: boolean }[] = [
    ...st.rivals,
    ...st.traffic,
  ];
  for (const c of all) {
    const dz = relDz(st, c.z);
    const lat = Math.abs(st.playerX - c.offset);
    if (
      Math.abs(dz) < SEG_LEN * 1.0 &&
      lat < 0.40 &&
      st.speed > c.speed &&
      st.crashCooldown <= 0
    ) {
      st.speed = Math.max(c.speed * 0.84, st.speed * 0.55);
      st.shake = 14;
      st.combo = 0;
      st.comboT = 0;
      st.crashCooldown = 0.85;
      st.playerX = clamp(st.playerX + (st.playerX < c.offset ? -0.24 : 0.24), -2.15, 2.15);
      c.nearArmed = false;
      burst(st, VIEW_W / 2, VIEW_H - 210, '#FBBF24', 16, 8);
      events.push({ type: 'crash' });
    } else if (
      dz < -SEG_LEN * 0.7 &&
      dz > -SEG_LEN * 2.4 &&
      lat >= 0.40 &&
      lat < 0.98 &&
      c.nearArmed &&
      st.speed > maxSp * 0.42
    ) {
      c.nearArmed = false;
      st.combo = Math.min(5, st.combo + 1);
      st.comboT = 4;
      const points = 100 * st.combo;
      st.score += points;
      st.nitro = Math.min(100, st.nitro + 9 + st.combo * 2);
      events.push({ type: 'nearMiss', combo: st.combo, points });
    }
    if (dz > SEG_LEN * 7) c.nearArmed = true;
  }

  /* coins (slight magnet) */
  for (const c of st.built.coins) {
    if (c.got) continue;
    const dz = c.z - (st.position + PLAYER_Z);
    if (Math.abs(dz) < SEG_LEN * 0.95 && Math.abs(st.playerX - c.offset) < 0.44) {
      c.got = true;
      st.coinsGot += 1;
      st.score += 50;
      st.nitro = Math.min(100, st.nitro + 4);
      burst(st, VIEW_W / 2, VIEW_H - 230, '#F59E0B', 10, 6);
      events.push({ type: 'coin' });
    }
  }

  /* particles */
  st.particles = st.particles.filter((p) => p.life > 0);
  st.particles.forEach((p) => {
    p.x += p.vx * dt * 3.2;
    p.y += p.vy * dt * 3.2;
    p.vy += 26 * dt;
    p.life -= dt * 1.5;
  });

  const rank = currentRank(st);
  if (rank < st.rank) events.push({ type: 'overtake', rank });
  st.rank = rank;

  if (st.position >= st.built.raceDistance) {
    st.phase = 'finished';
    events.push({ type: 'finish', rank });
  }
  return events;
}

export function raceRewards(st: RaceState): { coins: number; score: number; rank: number } {
  const rank = currentRank(st);
  const coins = st.coinsGot * 3 + [500, 350, 250, 180, 140, 110, 90, 70][rank - 1];
  const score = Math.round(st.score + st.coinsGot * 50 + (9 - rank) * 400);
  return { coins, score, rank };
}

/* ---------------- Projection (shared by renderer + tests) ---------------- */

export type Projected = { x: number; y: number; w: number; scale: number; camZ: number };

export function projectPoint(
  worldX: number,
  worldY: number,
  worldZ: number,
  camX: number,
  camY: number,
  camZ: number
): Projected {
  const cz = Math.max(1, worldZ - camZ);
  const scale = CAM_D / cz;
  return {
    x: VIEW_W / 2 + scale * (worldX - camX) * (VIEW_W / 2),
    y: VIEW_H / 2 - scale * (worldY - camY) * (VIEW_H / 2),
    w: scale * ROAD_W * (VIEW_W / 2),
    scale,
    camZ: cz,
  };
}
