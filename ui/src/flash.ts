// The Hit pad's flash: how bright it starts, and how it fades
import { clamp } from './envelope.ts';

const FRAMES_PER_SECOND = 30;
const MIN_FLASH = 0.25;

// Falls by 0.85 every 60th of a second until under 0.01
const decayed = (brightness: number, elapsedMs: number) => {
  const next = brightness * 0.85 ** (elapsedMs / (1000 / 60));
  return next < 0.01 ? 0 : next;
};

// A softer hit flashes dimmer, though never too dim to see
export const flashOf = (level: number) => clamp(level, MIN_FLASH, 1);

// The fade as an animation's keyframes, a 30th of a second apart, ending dark
export function flashFrames(flash: number) {
  const opacities = [flash];
  while (opacities.at(-1)! > 0) opacities.push(decayed(flash, (opacities.length * 1000) / FRAMES_PER_SECOND));
  return { keyframes: opacities.map((opacity) => ({ opacity })), duration: ((opacities.length - 1) * 1000) / FRAMES_PER_SECOND };
}
