// The Hit pad: harder the higher it's pressed, with the last hit's level and velocity
import { useEffect, useRef } from 'react';
import { juceHeight } from '@samplerealm/modules/editor/fonts.ts';
import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { useStillUi } from '@samplerealm/modules/editor/motion.ts';
import { clamp01 } from '@samplerealm/modules/editor/params.ts';
import { flashFrames, flashOf } from './flash.ts';
import { PAD_VELOCITY_INSET, padVelocityAt } from './layout.ts';

const TICK_HEIGHT = 1.5;
const TICK_OVERHANG = 2;
const BAR_WIDTH = 3;
const NUMBER_HEIGHT = 11;

interface TriggerPadProps {
  text: string;
  box: Rect;
  // Flashes whenever count changes, including hits from MIDI; a softer hit flashes dimmer
  hits: { count: number; level: number; velocity: number };
  // Harder the higher the pad is pressed
  onTrigger(velocity: number): void;
}

export function TriggerPad({ text, box, hits, onTrigger }: TriggerPadProps) {
  const flashLayer = useRef<HTMLSpanElement>(null);
  const still = useStillUi();

  // The flash is decoration, so a still UI goes without; the bar and the tick below are the hit itself.
  // Only its layer's opacity moves, which the page neither repaints nor runs script for
  useEffect(() => {
    if (still || hits.count === 0) return;
    const { keyframes, duration } = flashFrames(flashOf(hits.level));
    const fade = flashLayer.current?.animate(keyframes, duration);
    return () => fade?.cancel();
  }, [hits, still]);

  const velocity = clamp01(hits.velocity);
  const level = clamp01(hits.level);
  const barHeight = box.height - 2 * PAD_VELOCITY_INSET;

  return (
    <button
      type="button"
      className="absolute cursor-pointer rounded-lg text-fg lowercase"
      style={{
        ...box,
        fontSize: juceHeight(18),
        background: 'linear-gradient(color-mix(in srgb, var(--color-accent) 11%, transparent), color-mix(in srgb, var(--color-accent) 4%, transparent))',
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // The editor can be scaled, so the press is measured against the pad as drawn
        const drawn = e.currentTarget.getBoundingClientRect();
        onTrigger(padVelocityAt(((e.clientY - drawn.top) / drawn.height) * box.height, box.height));
      }}
    >
      {/* The accent over the pad, as far as the flash's opacity lets it show */}
      <span
        ref={flashLayer}
        className="pointer-events-none absolute inset-0 rounded-lg opacity-0 will-change-[opacity]"
        style={{ background: 'color-mix(in srgb, var(--color-accent) 32%, transparent)' }}
      />
      <span className="relative">{text}</span>
      {hits.count > 0 && (
        <>
          {/* The level and the tick move as layers: a hit repaints only its number */}
          <span className="pointer-events-none absolute" style={{ left: PAD_VELOCITY_INSET, top: PAD_VELOCITY_INSET, width: BAR_WIDTH, height: barHeight }}>
            <span className="absolute inset-0 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--color-accent) 25%, transparent)' }}>
              <span className="absolute inset-0 rounded-full bg-accent will-change-transform" style={{ transform: `translateY(${(1 - level) * 100}%)` }} />
            </span>
            <span
              className="absolute top-0 bg-fg will-change-transform"
              style={{ left: -TICK_OVERHANG, right: -TICK_OVERHANG, height: TICK_HEIGHT, transform: `translateY(${(1 - velocity) * barHeight}px)` }}
            />
          </span>
          <span
            className="pointer-events-none absolute inset-x-0 text-center opacity-70"
            style={{ bottom: PAD_VELOCITY_INSET, fontSize: juceHeight(NUMBER_HEIGHT), lineHeight: `${NUMBER_HEIGHT}px` }}
          >
            {Math.round(velocity * 127)}
          </span>
        </>
      )}
    </button>
  );
}
