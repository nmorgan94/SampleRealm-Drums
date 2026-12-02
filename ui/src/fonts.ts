import { juceHeight } from '@samplerealm/modules/editor/fonts.ts';

let canvas: HTMLCanvasElement | undefined;
// The body's font, and the space it adds after each letter as a share of the font's size. Read once: asking is slow
let bodyFont: { family: string; spacing: number } | undefined;

function readBodyFont() {
  const { fontFamily, fontSize, letterSpacing } = getComputedStyle(document.body);
  return { family: fontFamily, spacing: (parseFloat(letterSpacing) || 0) / (parseFloat(fontSize) || 1) };
}

// How wide text is in the editor's font, at a height as Text takes one
export function textWidth(text: string, height: number) {
  canvas ??= typeof document === 'undefined' ? undefined : document.createElement('canvas');
  const context = canvas?.getContext('2d');
  if (!context) return text.length * height * 0.6;
  bodyFont ??= readBodyFont();
  const size = juceHeight(height);
  context.font = `${size}px ${bodyFont.family}`;
  return context.measureText(text).width + text.length * bodyFont.spacing * size;
}
