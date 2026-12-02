// A hit crossing the plot in its own time: a line, and behind it the waveform it has passed, lit and fading
import { useEffect, useRef } from 'react';
import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { useStillUi } from '@samplerealm/modules/editor/motion.ts';
import type { DrumsBackend } from './backend.ts';
import { clamp } from './envelope.ts';

// How far behind the line the light reaches, as a share of the plot
const TRAIL = 0.3;

// The share of the animation the hit takes. The light fades where it ended for the rest
const CROSSING = 0.82;

// A softer hit shows fainter, though never too faint to see
const MIN_OPACITY = 0.3;

const MASK = 'linear-gradient(to right, transparent, black)';

interface TraceProps {
  backend: DrumsBackend;
  plot: Rect;
  // The waveform's outline, in the coordinates plot is in
  waveform: string;
  // Seconds across the plot, and how long the hit sounds
  viewSeconds: number;
  hitSeconds: number;
}

// The lit waveform is drawn once. The line and a window onto the waveform travel together, and the waveform moves back by
// as much to stay where it is: two layers moving, which the page neither repaints nor runs script for
export function Trace({ backend, plot, waveform, viewSeconds, hitSeconds }: TraceProps) {
  const head = useRef<HTMLDivElement>(null);
  const lit = useRef<SVGSVGElement>(null);
  const still = useStillUi();
  const trail = plot.width * TRAIL;

  useEffect(() => {
    if (still) return;
    let moving: Animation[] = [];

    const stopListening = backend.onHit((_, level) => {
      const seconds = Math.min(hitSeconds, viewSeconds);
      moving.forEach((animation) => animation.cancel());
      moving = [];
      if (!head.current || !lit.current || seconds <= 0) return;

      const end = (seconds / viewSeconds) * plot.width;
      const opacity = clamp(level, MIN_OPACITY, 1);
      const duration = (seconds * 1000) / CROSSING;
      const offset = [0, CROSSING, 1];
      const across = (to: number) => ['translateX(0px)', `translateX(${to}px)`, `translateX(${to}px)`];

      moving = [
        head.current.animate({ transform: across(end), opacity: [opacity, opacity, 0], offset }, duration),
        lit.current.animate({ transform: across(-end), offset }, duration),
      ];
    });

    return () => {
      stopListening();
      moving.forEach((animation) => animation.cancel());
    };
  }, [backend, still, plot.width, viewSeconds, hitSeconds]);

  if (still || plot.width <= 0 || plot.height <= 0) return null;

  return (
    <div className="pointer-events-none absolute overflow-hidden" style={plot}>
      <div ref={head} className="absolute inset-y-0 left-0 w-px opacity-0 will-change-transform">
        <div className="absolute inset-y-0 overflow-hidden" style={{ left: -trail, width: trail, maskImage: MASK, WebkitMaskImage: MASK }}>
          <svg ref={lit} className="absolute top-0 will-change-transform" style={{ left: trail }} width={plot.width} height={plot.height}>
            <path d={waveform} transform={`translate(${-plot.left} ${-plot.top})`} fill="var(--color-pale)" fillOpacity={0.9} />
          </svg>
        </div>
        <div className="absolute inset-0 bg-pale" />
      </div>
    </div>
  );
}
