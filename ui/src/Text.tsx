import type { CSSProperties, ReactNode } from 'react';
import { juceHeight } from '@samplerealm/modules/editor/fonts.ts';

interface TextProps {
  style: CSSProperties;
  // The JUCE font height
  size: number;
  bold?: boolean;
  dim?: boolean;
  right?: boolean;
  bottom?: boolean;
  children: ReactNode;
}

// One line of text in a box, centred vertically unless bottom
export function Text({ style, size, bold = false, dim = false, right = false, bottom = false, children }: TextProps) {
  const className = ['absolute flex', bottom ? 'items-end' : 'items-center', right && 'justify-end', bold && 'font-bold', dim && 'text-dim'];

  return (
    <div className={className.filter(Boolean).join(' ')} style={{ ...style, fontSize: juceHeight(size) }}>
      {children}
    </div>
  );
}
