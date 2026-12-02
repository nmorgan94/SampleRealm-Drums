// A titled frame, and where its controls go
import { NAME_HEIGHT } from './controls.tsx';
import { textWidth } from './fonts.ts';
import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { Text } from './Text.tsx';

const HEADER_HEIGHT = 26;
const TITLE_FONT = 14;

// Either side of the controls
const INSET = 6;
const NAME_GAP = 2;

// Room for the title and the header component side by side, and for the widest name under every knob
export function minimumWidth(title: string, names: string[], headerWidth = 0) {
  const widestName = Math.max(...names.map((name) => textWidth(name.toLowerCase(), NAME_HEIGHT)));
  return Math.ceil(Math.max(textWidth(title.toLowerCase(), TITLE_FONT) + headerWidth + 40, names.length * (widestName + NAME_GAP) + 2 * INSET));
}

// The header component at the title's right, the controls in a grid below
export function panelLayout(box: Rect, numControls: number, { columns = 0, headerWidth = 0, headerInset = 0 } = {}) {
  const numColumns = columns > 0 ? columns : numControls;
  const numRows = Math.ceil(numControls / Math.max(1, numColumns));
  const area = { left: box.left + INSET, top: box.top + HEADER_HEIGHT, width: box.width - 2 * INSET, height: box.height - HEADER_HEIGHT - INSET };
  const cellWidth = Math.trunc(area.width / Math.max(1, numColumns));
  const cellHeight = Math.trunc(area.height / Math.max(1, numRows));

  return {
    header: { left: box.left + box.width - 6 - headerInset - headerWidth, top: box.top + 3, width: headerWidth, height: HEADER_HEIGHT - 6 },
    controls: Array.from({ length: numControls }, (_, i): Rect => ({
      left: area.left + (i % numColumns) * cellWidth,
      top: area.top + Math.trunc(i / numColumns) * cellHeight,
      width: cellWidth,
      height: cellHeight,
    })),
  };
}

// The frame and title; the controls are laid out in the editor by panelLayout
export function Panel({ title, box }: { title: string; box: Rect }) {
  return (
    <div className="absolute rounded-xl border border-line bg-panel" style={box}>
      {/* Light catching its top edge */}
      <div className="absolute inset-x-3.5 -top-px h-px" style={{ background: 'linear-gradient(90deg, transparent, rgb(255 255 255 / 0.16), transparent)' }} />
      <Text style={{ left: 14, top: 2, height: HEADER_HEIGHT }} size={TITLE_FONT}>
        {title.toLowerCase()}
      </Text>
    </div>
  );
}
