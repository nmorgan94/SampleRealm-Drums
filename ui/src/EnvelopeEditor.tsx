// The envelopes' breakpoints, drawn over the hit's waveform and edited by dragging
import {
  useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import type { DrumsBackend, EnvelopeNode, Preview } from './backend.ts';
import { clampValue, duration, evaluate, formatTime, gridStep, gridValues, insertNode, removeNode, setNode, toDisplay, toDomain, toDomainNodes, viewSeconds } from './envelope.ts';
import { juceHeight } from '@samplerealm/modules/editor/fonts.ts';
import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { textWidth } from './fonts.ts';
import { Trace } from './Trace.tsx';

const NODE_RADIUS = 4.5;
const HANDLE_RADIUS = 3;
const HIT_RADIUS = 8;
const CURVE_PER_PIXEL = 1 / 120;
const CURVE_HIT_DISTANCE = 6;
const LEGEND_DOT = 6;
const LEGEND_GAP = 6;
const LEGEND_SPACING = 16;
const FONT = 12.5;
// The value beside the node or handle under the mouse
const TAG = { font: 11.5, height: 20, padding: 9, offset: 10 };

export interface Curve {
  envelope: number;
  name: string;
}

type Target = 'node' | 'handle' | 'curve' | 'legend';
// The node; for a handle, the node its segment leads into; for a curve or legend dot, the curve
type Hit = { target: Target; index: number } | null;

type Point = readonly [x: number, y: number];

const editsNode = (hit: Hit) => hit?.target === 'node' || hit?.target === 'handle';
const choosesCurve = (hit: Hit) => hit?.target === 'curve' || hit?.target === 'legend';
const sameHit = (a: Hit, b: Hit) => a?.target === b?.target && a?.index === b?.index;

const distance = ([x1, y1]: Point, [x2, y2]: Point) => Math.hypot(x1 - x2, y1 - y2);

const distanceToPolyline = (p: Point, points: readonly Point[]) => {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / length));
    best = Math.min(best, distance(p, [ax + t * (bx - ax), ay + t * (by - ay)]));
  }
  return best;
};

const toPath = (points: readonly Point[]) => points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');

interface EnvelopeEditorProps {
  backend: DrumsBackend;
  box: Rect;
  // Shown together; envelope is the one being edited
  curves: Curve[];
  envelope: number;
  onSelect(envelope: number): void;
  // Stretches the time axis, as Length does at playback
  timeScale: number;
  // Drawn behind the grid and curves
  preview: Preview | null;
  // In the top left corner: what the waveform is, a few words in the accent and the rest quiet
  caption?: { accent: string; rest: string };
  formatValue(envelope: number, value: number): string;
  formatGridValue(envelope: number, value: number): string;
  // Seconds across the plot, after the time scale
  onViewChange(seconds: number): void;
}

// Where the curves are drawn in the editor's box, inside its corner brackets and axis labels
const plotIn = (box: Rect): Rect => ({ left: 46, top: 26, width: Math.max(0, box.width - 70), height: Math.max(0, box.height - 64) });
const BRACKET = 12;

export function EnvelopeEditor({ backend, box, curves, envelope, onSelect, timeScale, preview, caption, formatValue, formatGridValue, onViewChange }: EnvelopeEditorProps) {
  const [all, setAll] = useState(() => backend.envelopes.map((_, index) => backend.getEnvelope(index)));
  const nodes = all[envelope]!;
  const spec = backend.envelopes[envelope]!;
  const [hover, setHover] = useState<Hit>(null);
  const [drag, setDrag] = useState<Hit>(null);
  const dragStart = useRef({ y: 0, curve: 0 });
  const choseOnPointerDown = useRef(false);
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    setAll(backend.envelopes.map((_, index) => backend.getEnvelope(index)));
    const unsubscribes = backend.envelopes.map((_, index) =>
      backend.subscribeEnvelope(index, (nodes) => setAll((current) => current.map((existing, i) => (i === index ? nodes : existing))))
    );
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [backend]);
  const ids = useId();

  // Spans the longest curve shown, so choosing another doesn't rescale the view; held still while dragging
  const longest = Math.max(duration(nodes), ...curves.map((curve) => duration(all[curve.envelope]!)));
  const [view, setView] = useState(() => viewSeconds(longest, timeScale));

  useEffect(() => {
    if (!drag) setView(viewSeconds(longest, timeScale));
  }, [drag, longest, timeScale]);

  useEffect(() => onViewChange(view), [view, onViewChange]);

  const plot = plotIn(box);
  const plotRight = plot.left + plot.width;
  const plotBottom = plot.top + plot.height;

  const timeToX = (time: number) => plot.left + ((time * timeScale) / view) * plot.width;
  const xToTime = (x: number) => (((x - plot.left) / plot.width) * view) / timeScale;

  const domainToY = (value: number, index: number) => {
    const info = backend.envelopes[index]!;
    const low = toDomain(info, info.min);
    const high = toDomain(info, info.max);
    return plotBottom - ((value - low) / (high - low)) * plot.height;
  };

  const valueToY = (value: number) => domainToY(toDomain(spec, value), envelope);

  const yToValue = (y: number) => {
    const low = toDomain(spec, spec.min);
    const high = toDomain(spec, spec.max);
    return clampValue(spec, toDisplay(spec, low + ((plotBottom - y) / plot.height) * (high - low)));
  };

  const domainNodes = useMemo(() => all.map((envelopeNodes, index) => toDomainNodes(backend.envelopes[index]!, envelopeNodes)), [all, backend]);

  const nodePosition = (index: number): Point => [timeToX(nodes[index]!.time), valueToY(nodes[index]!.value)];

  const handlePosition = (index: number): Point => {
    const midTime = 0.5 * (nodes[index - 1]!.time + nodes[index]!.time);
    return [timeToX(midTime), domainToY(evaluate(domainNodes[envelope]!, midTime), envelope)];
  };

  // One point per pixel up to the last node; callers draw the held tail
  const curvePoints = (index: number): Point[] => {
    const curve = domainNodes[index]!;
    const endX = Math.min(timeToX(duration(curve)), plotRight);
    const points: Point[] = [[plot.left, domainToY(evaluate(curve, 0), index)]];
    for (let x = plot.left + 1; x <= endX; x++) points.push([x, domainToY(evaluate(curve, xToTime(x)), index)]);
    points.push([endX, domainToY(curve.at(-1)?.value ?? 0, index)]);
    return points;
  };

  // Legend items sit in a row at the plot's top right, in curve order. Measured each time, as Orbitron may have loaded since
  const legendBoxes: Rect[] = [];
  for (let i = curves.length - 1, right = plotRight - 8; i >= 0; i--) {
    const width = LEGEND_DOT + LEGEND_GAP + textWidth(curves[i]!.name, FONT);
    legendBoxes[i] = { left: right - width, top: plot.top - 22, width, height: 16 };
    right -= width + LEGEND_SPACING;
  }

  const hasLegend = curves.length > 1;

  //==============================================================================
  const findFadedCurve = (p: Point): Hit => {
    if (p[0] < plot.left || p[0] > plotRight || p[1] < plot.top || p[1] > plotBottom) return null;

    // Clicks near the curve being edited, its held tail included, stay with it
    const active = curvePoints(envelope);
    let bestDistance = Math.min(CURVE_HIT_DISTANCE, distanceToPolyline(p, [...active, [plotRight, active.at(-1)![1]]]));
    let best: Hit = null;

    curves.forEach((curve, i) => {
      if (curve.envelope === envelope || all[curve.envelope]!.length < 2) return;
      const d = distanceToPolyline(p, curvePoints(curve.envelope));
      if (d < bestDistance) {
        best = { target: 'curve', index: i };
        bestDistance = d;
      }
    });

    return best;
  };

  const findTarget = (p: Point): Hit => {
    const nearest = (target: Target, first: number, position: (index: number) => Point): Hit => {
      let best: Hit = null;
      let bestDistance = HIT_RADIUS;
      for (let i = first; i < nodes.length; i++) {
        const d = distance(position(i), p);
        if (d < bestDistance) {
          best = { target, index: i };
          bestDistance = d;
        }
      }
      return best;
    };

    // The curve being edited wins; only a miss can choose another
    const onCurve = nearest('node', 0, nodePosition) ?? nearest('handle', 1, handlePosition);
    if (onCurve) return onCurve;

    if (hasLegend) {
      const legend = legendBoxes.findIndex((item) => p[0] >= item.left - 4 && p[0] <= item.left + item.width + 4 && p[1] >= item.top - 4 && p[1] <= item.top + item.height + 4);
      if (legend >= 0) return { target: 'legend', index: legend };
    }

    return findFadedCurve(p);
  };

  //==============================================================================
  // The editor may be scaled, as the demo page scales it
  const pointerPosition = (e: { clientX: number; clientY: number }): Point => {
    const rect = svg.current!.getBoundingClientRect();
    return [((e.clientX - rect.left) * box.width) / rect.width, ((e.clientY - rect.top) * box.height) / rect.height];
  };

  // An undo step of its own
  const edit = (next: EnvelopeNode[] | null) => {
    if (!next) return;
    backend.beginEnvelopeEdit();
    backend.setEnvelope(envelope, next);
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    svg.current?.focus();
    const hit = findTarget(pointerPosition(e));

    // The second click of a double-click keeps the first click's answer
    if (e.detail <= 1) choseOnPointerDown.current = choosesCurve(hit);
    if (!hit) return;

    if (choosesCurve(hit)) {
      setHover(null);
      onSelect(curves[hit.index]!.envelope);
      return;
    }

    // A Mac's Ctrl+click is its right click
    if (e.button === 2 || (e.button === 0 && e.ctrlKey && navigator.platform.startsWith('Mac'))) {
      if (hit.target === 'node') edit(removeNode(nodes, hit.index));
      return;
    }

    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // The whole drag is one undo step, and none if it never moves
    backend.beginEnvelopeEdit();
    dragStart.current = { y: pointerPosition(e)[1], curve: nodes[hit.index]!.curve };
    setDrag(hit);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = pointerPosition(e);

    if (!drag) {
      const hit = findTarget(p);
      if (!sameHit(hit, hover)) setHover(hit);
      return;
    }

    const node = { ...nodes[drag.index]! };

    if (drag.target === 'node') {
      node.time = xToTime(p[0]);
      node.value = yToValue(p[1]);
    } else {
      // Dragging the handle towards where the segment ends pushes the curve that way
      const direction = nodePosition(drag.index)[1] > nodePosition(drag.index - 1)[1] ? 1 : -1;
      node.curve = dragStart.current.curve + (p[1] - dragStart.current.y) * direction * CURVE_PER_PIXEL;
    }

    const next = setNode(spec, nodes, drag.index, node);
    const [before, after] = [nodes[drag.index]!, next[drag.index]!];
    if (before.time === after.time && before.value === after.value && before.curve === after.curve) return;

    backend.setEnvelope(envelope, next);
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    setDrag(null);
    setHover(findTarget(pointerPosition(e)));
  };

  const onDoubleClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    // The first click chose this curve, so the second shouldn't also edit it
    if (choseOnPointerDown.current) return;

    const p = pointerPosition(e);
    const hit = findTarget(p);

    if (hit?.target === 'node') edit(removeNode(nodes, hit.index));
    else if (hit?.target === 'handle') edit(setNode(spec, nodes, hit.index, { ...nodes[hit.index]!, curve: 0 }));
    else if (!hit && p[0] >= plot.left && p[0] <= plotRight && p[1] >= plot.top && p[1] <= plotBottom)
      edit(insertNode(spec, nodes, { time: xToTime(p[0]), value: yToValue(p[1]), curve: 0 })?.nodes ?? null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    // The node being dragged may not be there after
    if (drag) return;
    if (e.shiftKey) backend.redoEnvelope();
    else backend.undoEnvelope();
  };

  //==============================================================================
  const active = drag ?? hover;
  const isActive = (target: Target, index: number) => sameHit(active, { target, index });
  const hoveredCurve = choosesCurve(hover) ? hover!.index : -1;
  // The curve being edited is in the instrument's colour, and the rest are quiet
  const colour = 'var(--color-accent)';

  const readout = (() => {
    if (!editsNode(active)) return '';
    const node = nodes[active!.index];
    if (!node) return '';
    if (active!.target === 'handle') return `Curve ${node.curve.toFixed(2)}`;
    return `${formatValue(envelope, node.value)} · ${formatTime(node.time * timeScale)}`;
  })();

  // Beside the node or handle it reads, up and to the right, and turned back in where the plot ends
  const tag = (() => {
    if (!readout) return null;
    const [x, y] = active!.target === 'handle' ? handlePosition(active!.index) : nodePosition(active!.index);
    const width = Math.ceil(textWidth(readout, TAG.font)) + 2 * TAG.padding;
    const left = x + TAG.offset + width > plotRight ? x - TAG.offset - width : x + TAG.offset;
    const top = y - TAG.offset - TAG.height < plot.top ? y + TAG.offset : y - TAG.offset - TAG.height;
    return { left: Math.round(left), top: Math.round(top), width, height: TAG.height };
  })();

  const waveform = useMemo(() => {
    if (!preview || preview.samples.length === 0 || plot.width <= 0) return '';
    const { samples, sampleRate } = preview;
    const samplesPerPixel = (view * sampleRate) / plot.width;
    const centreY = plot.top + plot.height / 2;
    const half = plot.height / 2;
    const toY = (sample: number) => centreY - Math.max(-1, Math.min(1, sample)) * half;
    const upper: Point[] = [];
    const lower: Point[] = [];

    for (let x = 0; x < plot.width; x++) {
      const start = Math.round(x * samplesPerPixel);
      if (start >= samples.length) break;
      const end = Math.min(samples.length, Math.max(start + 1, Math.round((x + 1) * samplesPerPixel)));
      let min = Infinity;
      let max = -Infinity;
      for (let i = start; i < end; i++) {
        min = Math.min(min, samples[i]!);
        max = Math.max(max, samples[i]!);
      }
      upper.push([plot.left + x, toY(max)]);
      lower.push([plot.left + x, toY(min)]);
    }

    return upper.length ? `${toPath([...upper, ...lower.reverse()])} Z` : '';
  }, [preview, view, plot.left, plot.top, plot.width, plot.height]);

  const timeStep = gridStep(view, plot.width / 70);
  const times = Array.from({ length: Math.floor(view / timeStep + 1e-4) + 1 }, (_, i) => i * timeStep);
  const activePoints = nodes.length >= 2 ? curvePoints(envelope) : [];
  const activeEnd = activePoints.at(-1);
  const activePath = toPath(activePoints);
  // On to the plot's edge, at the last node's value
  const heldPath = `${activePath} L ${plotRight} ${activeEnd?.[1]}`;
  const clip = `${ids}-plot`;
  const gradient = `${ids}-fill`;
  const waveGradient = `${ids}-wave`;
  const textStyle = { fontSize: juceHeight(FONT) };
  const corners = [
    { x: 0.5, y: 0.5, across: 1, down: 1 },
    { x: box.width - 0.5, y: 0.5, across: -1, down: 1 },
    { x: 0.5, y: box.height - 0.5, across: 1, down: -1 },
    { x: box.width - 0.5, y: box.height - 0.5, across: -1, down: -1 },
  ];

  const cursor = hover?.target === 'node' ? 'grab' : hover?.target === 'handle' ? 'ns-resize' : hover ? 'pointer' : 'default';

  return (
    <div className="absolute" style={box}>
    {/* The one light in the editor: the instrument's colour, behind where a hit begins. Still, so it costs nothing once drawn */}
    <div
      className="pointer-events-none absolute"
      style={{
        left: plot.left - 60,
        top: plot.top - 20,
        width: plot.width * 0.62,
        height: plot.height + 40,
        background: 'radial-gradient(closest-side, color-mix(in srgb, var(--color-accent) 17%, transparent), transparent)',
      }}
    />
    <svg
      ref={svg}
      className="absolute inset-0 outline-none select-none touch-none"
      style={{ cursor: drag?.target === 'node' ? 'grabbing' : cursor }}
      width={box.width}
      height={box.height}
      tabIndex={0}
      role="application"
      aria-label="Envelope editor"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => !drag && setHover(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <defs>
        <clipPath id={clip}>
          <rect x={plot.left} y={plot.top} width={Math.max(0, plot.width)} height={Math.max(0, plot.height)} />
        </clipPath>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={0} y1={plot.top} x2={0} y2={plotBottom}>
          <stop offset="0%" stopColor={colour} stopOpacity={0.2} />
          <stop offset="100%" stopColor={colour} stopOpacity={0} />
        </linearGradient>
        <linearGradient id={waveGradient} gradientUnits="userSpaceOnUse" x1={plot.left} y1={0} x2={plotRight} y2={0}>
          <stop offset="0%" stopColor={colour} stopOpacity={0.2} />
          <stop offset="70%" stopColor={colour} stopOpacity={0.09} />
          <stop offset="100%" stopColor={colour} stopOpacity={0.03} />
        </linearGradient>
      </defs>

      {/* The display has no box: a bracket at each corner */}
      {corners.map(({ x, y, across, down }) => (
        <path key={`${x} ${y}`} d={`M ${x + across * BRACKET} ${y} H ${x} V ${y + down * BRACKET}`} stroke="var(--color-fg)" strokeOpacity={0.35} fill="none" />
      ))}

      {waveform && <path d={waveform} fill={`url(#${waveGradient})`} clipPath={`url(#${clip})`} />}

      {/* Time, in seconds after the time scale; labels kept inside the component */}
      {times.map((seconds) => {
        const x = plot.left + (seconds / view) * plot.width;
        const atEdge = x + 30 > box.width;
        return (
          <text key={seconds} x={atEdge ? box.width : x} y={plotBottom + 18} textAnchor={atEdge ? 'end' : seconds === 0 ? 'start' : 'middle'} dominantBaseline="middle" fill="var(--color-faint)" style={textStyle}>
            {formatTime(seconds)}
          </text>
        );
      })}

      {gridValues(spec).map((value) => {
        const y = valueToY(value);
        return (
          <g key={value}>
            <line x1={plot.left} y1={Math.round(y) + 0.5} x2={plotRight} y2={Math.round(y) + 0.5} stroke="var(--color-grid)" />
            <text x={plot.left - 10} y={y} textAnchor="end" dominantBaseline="middle" fill="var(--color-faint)" style={textStyle}>
              {formatGridValue(envelope, value)}
            </text>
          </g>
        );
      })}

      <g clipPath={`url(#${clip})`}>
        {curves.map((curve, i) => {
          if (curve.envelope === envelope || all[curve.envelope]!.length < 2) return null;
          const points = curvePoints(curve.envelope);
          const end = points.at(-1)!;
          const opacity = hoveredCurve === i ? 0.7 : 0.22;
          return (
            <g key={curve.envelope} stroke="var(--color-fg)" strokeOpacity={opacity} fill="none">
              <path d={toPath(points)} strokeWidth={1} strokeLinejoin="round" strokeLinecap="round" />
              <line x1={end[0]} y1={end[1]} x2={plotRight} y2={end[1]} strokeWidth={1} />
            </g>
          );
        })}

        {/* The curve being edited glows: wider, fainter strokes under it, as a blur would be drawn again on every move */}
        {activeEnd && (
          <g fill="none" stroke={colour} strokeLinejoin="round" strokeLinecap="round">
            <path d={`${heldPath} L ${plotRight} ${plotBottom} L ${plot.left} ${plotBottom} Z`} fill={`url(#${gradient})`} stroke="none" />
            <path d={heldPath} strokeWidth={9} strokeOpacity={0.08} />
            <path d={heldPath} strokeWidth={5} strokeOpacity={0.16} />
            <path d={activePath} strokeWidth={1.8} />
            <line x1={activeEnd[0]} y1={activeEnd[1]} x2={plotRight} y2={activeEnd[1]} strokeOpacity={0.45} strokeWidth={1.5} />
          </g>
        )}
      </g>

      {activeEnd &&
        nodes.slice(1).map((_, i) => {
          const index = i + 1;
          const [x, y] = handlePosition(index);
          const on = isActive('handle', index);
          return <circle key={`h${index}`} cx={x} cy={y} r={on ? HANDLE_RADIUS + 1.5 : HANDLE_RADIUS} fill={colour} fillOpacity={on ? 1 : 0.5} />;
        })}

      {activeEnd &&
        nodes.map((_, index) => {
          const [x, y] = nodePosition(index);
          const on = isActive('node', index);
          return (
            <g key={`n${index}`}>
              {on && <circle cx={x} cy={y} r={NODE_RADIUS * 2} fill={colour} fillOpacity={0.18} />}
              <circle cx={x} cy={y} r={NODE_RADIUS} fill={on ? 'var(--color-pale)' : 'var(--color-background)'} stroke={colour} strokeWidth={1.5} />
            </g>
          );
        })}

      {hasLegend &&
        curves.map((curve, i) => {
          const item = legendBoxes[i]!;
          const selected = curve.envelope === envelope;
          const hovered = hoveredCurve === i;
          const cy = item.top + item.height / 2;
          return (
            <g key={curve.envelope}>
              {/* Filled for the curve being edited, hollow for the rest */}
              {selected ? (
                <circle cx={item.left + LEGEND_DOT / 2} cy={cy} r={LEGEND_DOT / 2} fill={colour} />
              ) : (
                <circle cx={item.left + LEGEND_DOT / 2} cy={cy} r={LEGEND_DOT / 2 - 0.5} fill="none" stroke="var(--color-fg)" strokeOpacity={0.6} strokeWidth={1} />
              )}
              <text x={item.left + LEGEND_DOT + LEGEND_GAP} y={cy} dominantBaseline="middle" fill={selected || hovered ? 'var(--color-fg)' : 'var(--color-dim)'} style={textStyle}>
                {curve.name.toLowerCase()}
              </text>
            </g>
          );
        })}

      {caption && (
        <text x={BRACKET + 4} y={plot.top - 14} dominantBaseline="middle" style={textStyle}>
          <tspan fill={colour} fontWeight={700}>
            {caption.accent}
          </tspan>
          <tspan dx={8} fill="var(--color-faint)">
            {caption.rest}
          </tspan>
        </text>
      )}

      {tag && (
        <g pointerEvents="none">
          <rect x={tag.left + 0.5} y={tag.top + 0.5} width={tag.width} height={tag.height} rx={6} fill="var(--color-menu)" stroke="var(--color-fg)" strokeOpacity={0.16} />
          <text x={tag.left + tag.width / 2} y={tag.top + tag.height / 2 + 0.5} textAnchor="middle" dominantBaseline="middle" fill="var(--color-fg)" style={{ fontSize: juceHeight(TAG.font) }}>
            {readout}
          </text>
        </g>
      )}
    </svg>
    <Trace backend={backend} plot={plot} waveform={waveform} viewSeconds={view} hitSeconds={preview ? preview.samples.length / preview.sampleRate : 0} />
    </div>
  );
}
