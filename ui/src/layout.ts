import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { clamp } from './envelope.ts';

// The Hit pad's velocity bar stops this far from its top and bottom
export const PAD_VELOCITY_INSET = 8;

// How hard a press at y plays: full at the bar's top, the softest hit at its bottom
export const padVelocityAt = (y: number, height: number) => clamp((height - PAD_VELOCITY_INSET - y) / (height - 2 * PAD_VELOCITY_INSET), 1 / 127, 1);

export interface RowPanel {
  numControls: number;
  minimumWidth: number;
}

// Panels as wide as their number of controls, none narrower than its minimum, the last taking what rounding leaves
export function layOutRow(panels: readonly RowPanel[], area: Rect, gap: number): Rect[] {
  const atMinimum = new Set<RowPanel>();
  let controlWidth = 0;

  for (let changed = true; changed; ) {
    let spare = area.width - gap * (panels.length - 1);
    let numControls = 0;

    for (const panel of panels) {
      if (atMinimum.has(panel)) spare -= panel.minimumWidth;
      else numControls += panel.numControls;
    }

    controlWidth = Math.trunc(spare / Math.max(1, numControls));
    changed = false;

    for (const panel of panels) {
      if (!atMinimum.has(panel) && controlWidth * panel.numControls < panel.minimumWidth) {
        atMinimum.add(panel);
        changed = true;
      }
    }
  }

  let { left, width } = area;
  const removeFromLeft = (amount: number) => {
    const taken = Math.min(Math.max(0, amount), width);
    const box = { left, top: area.top, width: taken, height: area.height };
    left += taken;
    width -= taken;
    return box;
  };

  return panels.map((panel, index) => {
    const wanted = atMinimum.has(panel) ? panel.minimumWidth : controlWidth * panel.numControls;
    const box = index === panels.length - 1 ? { left, top: area.top, width, height: area.height } : removeFromLeft(wanted);
    removeFromLeft(gap);
    return box;
  });
}
