/**
 * Hollowmere drawn as flat SVG silhouettes. `Town` is the close-up used by cutscenes (16:9, anchored to the
 * bottom); `Skyline` is the long strip along the bottom of the banner. Colours come from CSS (fill / --nf-win).
 */
import { memo } from 'react';

const HOUSES: [x: number, w: number, h: number, roof: number][] = [
  [14, 64, 58, 28],
  [92, 52, 44, 26],
  [156, 78, 70, 32],
  [250, 46, 52, 24],
  [312, 40, 116, 0], // the chapel
  [366, 70, 56, 28],
  [448, 58, 78, 30],
  [518, 48, 46, 24],
  [576, 64, 62, 28],
];
const TREES: [x: number, y: number, s: number][] = [
  [2, 300, 30],
  [236, 302, 26],
  [300, 300, 22],
  [630, 300, 32],
  [434, 302, 24],
];

/** Window index that goes dark in the "taken" scene. */
export const LOST_WINDOW = 5;

export const Town = memo(function Town() {
  const land: React.ReactNode[] = [];
  const wins: React.ReactNode[] = [];
  let n = 0;
  HOUSES.forEach(([x, w, h, r], i) => {
    const top = 300 - h;
    land.push(<rect key={`b${i}`} x={x} y={top} width={w} height={h + 12} />);
    if (r) {
      land.push(<polygon key={`r${i}`} points={`${x - 6},${top} ${x + w / 2},${top - r} ${x + w + 6},${top}`} />);
      land.push(<rect key={`c${i}`} x={x + w * 0.7} y={top - r * 0.8} width={7} height={r * 0.6} />);
    } else {
      land.push(<polygon key={`r${i}`} points={`${x - 3},${top} ${x + w / 2},${top - 70} ${x + w + 3},${top}`} />);
    }
    for (const c of w > 60 ? [0.25, 0.62] : [0.38]) {
      wins.push(
        <rect
          key={`w${n}`}
          className={`nf-win${n === LOST_WINDOW ? ' lost' : ''}`}
          x={x + w * c}
          y={top + h * 0.32}
          width={10}
          height={13}
          rx={1.5}
          style={{ ['--d' as string]: `${((n * 5) % 11) * 0.17}s` }}
        />,
      );
      n++;
    }
  });
  return (
    <svg className="nf-town" viewBox="0 0 640 360" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <g className="nf-land">
        {land}
        {TREES.map(([x, y, s], i) => (
          <polygon key={`t${i}`} points={`${x - s / 2.4},${y} ${x},${y - s * 1.8} ${x + s / 2.4},${y}`} />
        ))}
        <path d="M0 302 Q160 286 320 298 T640 292 V360 H0Z" />
      </g>
      {wins}
    </svg>
  );
});

const SW = [64, 52, 78, 46, 70, 58, 48, 64, 84, 54];
const SH = [52, 40, 64, 46, 50, 70, 42, 56, 60, 48];

export const Skyline = memo(function Skyline() {
  const land: React.ReactNode[] = [];
  const wins: React.ReactNode[] = [];
  let x = 0;
  let i = 0;
  while (x < 1280) {
    const w = SW[i % SW.length];
    const h = SH[(i * 3) % SH.length];
    const top = 130 - h;
    if (i % 7 === 4) {
      land.push(<rect key={`b${i}`} x={x} y={top - 30} width={40} height={h + 40} />);
      land.push(<polygon key={`r${i}`} points={`${x - 3},${top - 30} ${x + 20},${top - 96} ${x + 43},${top - 30}`} />);
      wins.push(<rect key={`w${i}`} className="nf-win" x={x + 15} y={top - 6} width={10} height={12} rx={1.5} />);
      x += 58;
    } else {
      const r = w * 0.38;
      land.push(<rect key={`b${i}`} x={x} y={top} width={w} height={h + 12} />);
      land.push(<polygon key={`r${i}`} points={`${x - 5},${top} ${x + w / 2},${top - r} ${x + w + 5},${top}`} />);
      land.push(<rect key={`c${i}`} x={x + w * 0.7} y={top - r * 0.8} width={7} height={r * 0.6} />);
      (w > 60 ? [0.24, 0.62] : [0.38]).forEach((c, k) =>
        wins.push(<rect key={`w${i}-${k}`} className={`nf-win${(i + k) % 3 === 0 ? ' dim' : ''}`} x={x + w * c} y={top + h * 0.3} width={10} height={12} rx={1.5} />),
      );
      if (i % 3 === 1) land.push(<polygon key={`t${i}`} points={`${x + w + 8},132 ${x + w + 20},${100 - (i % 4) * 6} ${x + w + 32},132`} />);
      x += w + (i % 3 === 1 ? 40 : 14);
    }
    i++;
  }
  return (
    <svg className="nf-skyline" viewBox="0 0 1280 140" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <g className="nf-land">
        {land}
        <path d="M0 132 Q320 122 640 130 T1280 126 V140 H0Z" />
      </g>
      {wins}
    </svg>
  );
});
