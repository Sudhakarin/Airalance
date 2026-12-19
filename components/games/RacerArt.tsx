// components/games/RacerArt.tsx
// Hand-drawn SVG art for AIRA GP — no image assets (OTA-safe).
// CarRear: chase-view supercar used in race + menu hero.
// CarSide: showroom profile used in the garage.
// HeroBackdrop: neon-city skyline + road for menu / garage scenes.

import React, { useId } from 'react';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp((n >> 16) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

type CarProps = {
  x: number;
  y: number;
  w: number;
  color: string;
  accent: string;
  tilt?: number;
  flame?: boolean;
  brake?: boolean;
  glow?: boolean;
  opacity?: number;
};

/** Rear chase-view supercar, centred on (x, y), width w. */
export function CarRear({
  x,
  y,
  w,
  color,
  accent,
  tilt = 0,
  flame = false,
  brake = false,
  glow = false,
  opacity = 1,
}: CarProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const h = w * 0.52;
  const flameLen = h * (0.75 + Math.random() * 0.45);
  return (
    <G transform={`translate(${x} ${y}) rotate(${tilt})`} opacity={opacity}>
      <Defs>
        <LinearGradient id={`body${uid}`} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={shade(color, -42)} />
          <Stop offset="0.28" stopColor={color} />
          <Stop offset="0.5" stopColor={shade(color, 58)} />
          <Stop offset="0.72" stopColor={color} />
          <Stop offset="1" stopColor={shade(color, -46)} />
        </LinearGradient>
        <LinearGradient id={`win${uid}`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#3B4A63" />
          <Stop offset="0.45" stopColor="#0B1220" />
          <Stop offset="1" stopColor="#1B2A47" />
        </LinearGradient>
        <LinearGradient id={`tail${uid}`} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#991B1B" />
          <Stop offset="0.5" stopColor={brake ? '#FCA5A5' : '#F87171'} />
          <Stop offset="1" stopColor="#991B1B" />
        </LinearGradient>
        <LinearGradient id={`flame${uid}`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#BAE6FD" />
          <Stop offset="0.35" stopColor="#22D3B8" />
          <Stop offset="0.7" stopColor="#7C5CFF" />
          <Stop offset="1" stopColor="#F43F5E" stopOpacity="0" />
        </LinearGradient>
      </Defs>

      {/* underglow + shadow */}
      <Ellipse cx={0} cy={h * 0.52} rx={w * 0.54} ry={h * 0.17} fill="rgba(0,0,0,0.5)" />
      <Ellipse
        cx={0}
        cy={h * 0.5}
        rx={w * 0.46}
        ry={h * 0.11}
        fill={accent}
        opacity={glow ? 0.34 : 0.16}
      />

      {/* nitro flames */}
      {flame &&
        [-w * 0.24, w * 0.24].map((fx, i) => (
          <Path
            key={i}
            d={`M ${fx - w * 0.075} ${h * 0.42} L ${fx} ${h * 0.42 + flameLen} L ${fx + w * 0.075} ${h * 0.42} Z`}
            fill={`url(#flame${uid})`}
          />
        ))}

      {/* wheels */}
      {[-w * 0.5, w * 0.5].map((wx, i) => (
        <G key={i}>
          <Rect x={wx - w * 0.085} y={-h * 0.02} width={w * 0.17} height={h * 0.52} rx={7} fill="#07090F" />
          <Rect x={wx - w * 0.045} y={h * 0.1} width={w * 0.09} height={h * 0.28} rx={5} fill="#24304A" />
        </G>
      ))}

      {/* body */}
      <Path
        d={`M ${-w * 0.5} ${h * 0.42}
            Q ${-w * 0.52} ${-h * 0.05} ${-w * 0.4} ${-h * 0.16}
            Q ${-w * 0.3} ${-h * 0.52} ${-w * 0.16} ${-h * 0.56}
            L ${w * 0.16} ${-h * 0.56}
            Q ${w * 0.3} ${-h * 0.52} ${w * 0.4} ${-h * 0.16}
            Q ${w * 0.52} ${-h * 0.05} ${w * 0.5} ${h * 0.42}
            Q 0 ${h * 0.56} ${-w * 0.5} ${h * 0.42} Z`}
        fill={`url(#body${uid})`}
      />
      {/* haunches highlight */}
      <Path
        d={`M ${-w * 0.5} ${h * 0.3} Q ${-w * 0.44} ${-h * 0.1} ${-w * 0.34} ${-h * 0.18} L ${-w * 0.3} ${h * 0.34} Q ${-w * 0.42} ${h * 0.4} ${-w * 0.5} ${h * 0.3} Z`}
        fill="rgba(255,255,255,0.13)"
      />
      <Path
        d={`M ${w * 0.5} ${h * 0.3} Q ${w * 0.44} ${-h * 0.1} ${w * 0.34} ${-h * 0.18} L ${w * 0.3} ${h * 0.34} Q ${w * 0.42} ${h * 0.4} ${w * 0.5} ${h * 0.3} Z`}
        fill="rgba(0,0,0,0.16)"
      />

      {/* rear window */}
      <Path
        d={`M ${-w * 0.27} ${-h * 0.5} L ${w * 0.27} ${-h * 0.5}
            Q ${w * 0.34} ${-h * 0.2} ${w * 0.35} ${-h * 0.1}
            L ${-w * 0.35} ${-h * 0.1}
            Q ${-w * 0.34} ${-h * 0.2} ${-w * 0.27} ${-h * 0.5} Z`}
        fill={`url(#win${uid})`}
      />
      <Path
        d={`M ${-w * 0.2} ${-h * 0.5} L ${-w * 0.02} ${-h * 0.5} L ${-w * 0.16} ${-h * 0.12} L ${-w * 0.28} ${-h * 0.12} Z`}
        fill="rgba(186,230,253,0.3)"
      />
      {/* centre stripe */}
      <Rect x={-w * 0.035} y={-h * 0.56} width={w * 0.07} height={h * 0.34} rx={4} fill={accent} opacity={0.92} />

      {/* spoiler */}
      <Rect x={-w * 0.3} y={-h * 0.23} width={w * 0.07} height={h * 0.2} rx={3} fill="#0B0D14" />
      <Rect x={w * 0.23} y={-h * 0.23} width={w * 0.07} height={h * 0.2} rx={3} fill="#0B0D14" />
      <Rect x={-w * 0.55} y={-h * 0.315} width={w * 1.1} height={h * 0.09} rx={6} fill="#0B0D14" />
      <Rect x={-w * 0.55} y={-h * 0.315} width={w * 1.1} height={h * 0.03} rx={4} fill={accent} />

      {/* tail-light bar */}
      <Rect
        x={-w * 0.44}
        y={h * 0.1}
        width={w * 0.88}
        height={h * (brake ? 0.115 : 0.085)}
        rx={8}
        fill={`url(#tail${uid})`}
      />
      {/* diffuser + exhausts */}
      <Rect x={-w * 0.42} y={h * 0.3} width={w * 0.84} height={h * 0.16} rx={8} fill="#0B0D14" />
      {[-w * 0.24, w * 0.24].map((ex, i) => (
        <G key={i}>
          <Ellipse cx={ex} cy={h * 0.38} rx={w * 0.075} ry={h * 0.055} fill="#94A3B8" />
          <Ellipse cx={ex} cy={h * 0.38} rx={w * 0.045} ry={h * 0.032} fill="#0F172A" />
        </G>
      ))}
    </G>
  );
}

/** Side-profile supercar for the garage showroom. Centred on (x, y). */
export function CarSide({ x, y, w, color, accent }: CarProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const h = w * 0.3;
  const wheel = (cx: number) => (
    <G>
      <Circle cx={cx} cy={h * 0.34} r={h * 0.34} fill="#07090F" />
      <Circle cx={cx} cy={h * 0.34} r={h * 0.21} fill="#1E293B" />
      {[0, 72, 144, 216, 288].map((a) => {
        const rad = (a * Math.PI) / 180;
        return (
          <Path
            key={a}
            d={`M ${cx} ${h * 0.34} L ${cx + Math.cos(rad) * h * 0.2} ${h * 0.34 + Math.sin(rad) * h * 0.2}`}
            stroke={accent}
            strokeWidth={h * 0.045}
            strokeLinecap="round"
          />
        );
      })}
      <Circle cx={cx} cy={h * 0.34} r={h * 0.06} fill="#E2E8F0" />
    </G>
  );
  return (
    <G transform={`translate(${x} ${y})`}>
      <Defs>
        <LinearGradient id={`side${uid}`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={shade(color, 62)} />
          <Stop offset="0.45" stopColor={color} />
          <Stop offset="1" stopColor={shade(color, -48)} />
        </LinearGradient>
        <LinearGradient id={`glass${uid}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#3B4A63" />
          <Stop offset="1" stopColor="#0B1220" />
        </LinearGradient>
      </Defs>
      <Ellipse cx={0} cy={h * 0.72} rx={w * 0.5} ry={h * 0.14} fill="rgba(0,0,0,0.55)" />
      <Ellipse cx={0} cy={h * 0.7} rx={w * 0.44} ry={h * 0.09} fill={accent} opacity={0.3} />
      {/* body silhouette, nose to the left */}
      <Path
        d={`M ${-w * 0.5} ${h * 0.34}
            Q ${-w * 0.52} ${h * 0.05} ${-w * 0.4} ${-h * 0.02}
            Q ${-w * 0.22} ${-h * 0.14} ${-w * 0.08} ${-h * 0.42}
            Q 0 ${-h * 0.58} ${w * 0.14} ${-h * 0.56}
            Q ${w * 0.3} ${-h * 0.52} ${w * 0.4} ${-h * 0.3}
            L ${w * 0.5} ${-h * 0.34}
            Q ${w * 0.53} ${-h * 0.05} ${w * 0.5} ${h * 0.3}
            Q ${w * 0.48} ${h * 0.52} ${w * 0.36} ${h * 0.52}
            A ${h * 0.38} ${h * 0.38} 0 0 0 ${w * 0.2} ${h * 0.52}
            L ${-w * 0.18} ${h * 0.52}
            A ${h * 0.38} ${h * 0.38} 0 0 0 ${-w * 0.34} ${h * 0.52}
            Q ${-w * 0.48} ${h * 0.52} ${-w * 0.5} ${h * 0.34} Z`}
        fill={`url(#side${uid})`}
      />
      {/* glasshouse */}
      <Path
        d={`M ${-w * 0.06} ${-h * 0.4}
            Q ${w * 0.02} ${-h * 0.54} ${w * 0.13} ${-h * 0.52}
            Q ${w * 0.26} ${-h * 0.48} ${w * 0.33} ${-h * 0.28}
            L ${w * 0.05} ${-h * 0.24}
            Q ${-w * 0.03} ${-h * 0.3} ${-w * 0.06} ${-h * 0.4} Z`}
        fill={`url(#glass${uid})`}
      />
      {/* character line + side skirt */}
      <Path
        d={`M ${-w * 0.44} ${h * 0.18} Q 0 ${-h * 0.05} ${w * 0.46} ${h * 0.05}`}
        stroke="rgba(255,255,255,0.35)"
        strokeWidth={h * 0.035}
        fill="none"
        strokeLinecap="round"
      />
      <Rect x={-w * 0.17} y={h * 0.42} width={w * 0.36} height={h * 0.09} rx={4} fill="#0B0D14" />
      <Rect x={-w * 0.17} y={h * 0.42} width={w * 0.36} height={h * 0.03} rx={2} fill={accent} />
      {/* headlight + tail light */}
      <Path
        d={`M ${-w * 0.5} ${h * 0.12} L ${-w * 0.36} ${h * 0.02} L ${-w * 0.34} ${h * 0.14} L ${-w * 0.48} ${h * 0.22} Z`}
        fill="#FEF9C3"
      />
      <Rect x={w * 0.44} y={-h * 0.12} width={w * 0.06} height={h * 0.14} rx={4} fill="#F87171" />
      {/* rear wing */}
      <Path
        d={`M ${w * 0.34} ${-h * 0.34} L ${w * 0.52} ${-h * 0.44} L ${w * 0.53} ${-h * 0.34} L ${w * 0.38} ${-h * 0.26} Z`}
        fill="#0B0D14"
      />
      {wheel(-w * 0.26)}
      {wheel(w * 0.28)}
    </G>
  );
}

/** Deterministic neon skyline used behind menu/garage. */
export function Skyline({
  width,
  baseY,
  seed = 3,
  tone = '#0D1322',
  windowColor = 'rgba(253,230,138,0.9)',
}: {
  width: number;
  baseY: number;
  seed?: number;
  tone?: string;
  windowColor?: string;
}) {
  const buildings: React.ReactNode[] = [];
  let x = -10;
  let i = 0;
  while (x < width + 20) {
    const bw = 34 + ((i * 37 + seed * 13) % 52);
    const bh = 70 + ((i * 53 + seed * 29) % 170);
    buildings.push(
      <Rect key={`b${i}`} x={x} y={baseY - bh} width={bw} height={bh} fill={tone} />
    );
    for (let wy = 12; wy < bh - 12; wy += 19) {
      for (let wx = 7; wx < bw - 9; wx += 15) {
        if ((i * 7 + wx + wy) % 3 !== 0) {
          buildings.push(
            <Rect
              key={`w${i}-${wx}-${wy}`}
              x={x + wx}
              y={baseY - bh + wy}
              width={4.5}
              height={6.5}
              fill={windowColor}
              opacity={0.55 + ((wx + wy) % 40) / 90}
            />
          );
        }
      }
    }
    x += bw + 5;
    i++;
  }
  return <G>{buildings}</G>;
}

export default function RacerArt() {
  return (
    <Svg width={10} height={10}>
      <Circle cx={5} cy={5} r={4} fill="#7C5CFF" />
    </Svg>
  );
}
