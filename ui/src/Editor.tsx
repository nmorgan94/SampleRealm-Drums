// The editor, in the plugin's WebView and in the demo
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { LOW_POWER_TICKS_PER_DRAW, useLowPowerUi } from '@samplerealm/modules/editor/lowPower.ts';
import { EditorRootContext } from '@samplerealm/modules/editor/editorRoot.ts';
import { HeaderBar, type HeaderLayout } from '@samplerealm/modules/editor/HeaderBar.tsx';
import { useParam } from '@samplerealm/modules/editor/hooks.ts';
import { centred, type Rect } from '@samplerealm/modules/editor/layout.ts';
import { LevelMeter } from '@samplerealm/modules/editor/LevelMeter.tsx';
import { useManual } from '@samplerealm/modules/editor/ManualOverlay.tsx';
import { usePrompt } from '@samplerealm/modules/editor/PromptOverlay.tsx';
import manualText from '../../Assets/Manual.md?raw';
import type { DrumsBackend, Loop, Preview } from './backend.ts';
import { ChoiceBox, ChoiceTabs, Knob, Select, TextButton, Toggle } from './controls.tsx';
import { EnvelopeEditor, type Curve } from './EnvelopeEditor.tsx';
import { useHits } from './hooks.ts';
import { layOutRow } from './layout.ts';
import { minimumWidth, Panel, panelLayout } from './Panel.tsx';
import { hertzText } from './params.ts';
import { Text } from './Text.tsx';
import { StepRow } from './StepRow.tsx';
import { TriggerPad } from './TriggerPad.tsx';

// As editorWidth and editorHeight in Source/webview/DrumsWebView.cpp
export const EDITOR_WIDTH = 1080;
export const EDITOR_HEIGHT = 610;

const MAX_PREVIEW_SECONDS = 8;
const PREVIEWS_PER_SECOND = 30;

// The title's two lines, and the instruments to their right
const TITLE_LAYOUT = { textWidth: 150, largeHeight: 22, inset: 12, switchWidth: 232, switchHeight: 34 };
const SMALL_LINE_HEIGHT = 16;
const SMALL_FONT_HEIGHT = 11;

const METER = { width: 27, height: 38 };

const HEADER_LAYOUT: HeaderLayout = {
  height: 68,
  edge: 16,
  titleWidth: TITLE_LAYOUT.textWidth + TITLE_LAYOUT.switchWidth,
  titleHeight: TITLE_LAYOUT.largeHeight,
  gap: 22,
  controlsHeight: 30,
  meterWidth: METER.width,
  meterInset: 12,
};

// The display has no panel behind it, and so takes the room one would
const BOXES = {
  envelopeEditor: { left: 20, top: 70, width: 786, height: 396 },
  global: { left: 824, top: 70, width: 240, height: 216 },
  audition: { left: 824, top: 296, width: 240, height: 170 },
  stepReadout: { left: 838, top: 301, width: 212, height: 16 },
  pad: { left: 832, top: 324, width: 224, height: 62 },
  steps: { left: 838, top: 396, width: 212, height: 22 },
  loopPattern: { left: 836, top: 430, width: 140, height: 26 },
  loopButton: { left: 984, top: 430, width: 72, height: 26 },
  panelRow: { left: 16, top: 478, width: 1048, height: 120 },
} satisfies Record<string, Rect>;

const PANEL_GAP = 10;

// By DrumEnvelopes::Index; the first curve is the one shown on switching to the instrument
const CURVES: Curve[][] = [
  [
    { envelope: 0, name: 'Pitch' },
    { envelope: 1, name: 'Amp' },
  ],
  [
    { envelope: 2, name: 'Pitch' },
    { envelope: 3, name: 'Body' },
    { envelope: 4, name: 'Noise' },
  ],
  [
    { envelope: 5, name: 'Metal' },
    { envelope: 6, name: 'Noise' },
  ],
];

interface PanelSpec {
  title: string;
  // The parameter, and the label if not its name
  controls: [id: string, label?: string][];
  // A choice box, or a Toggle
  header?: { id: string; width: number; inset?: number; toggle?: boolean };
  columns?: number;
}

const GLOBAL: PanelSpec = { title: 'Global', columns: 2, header: { id: 'keyTrack', width: 76, inset: 19, toggle: true }, controls: [['tune'], ['length'], ['pitchDepth'], ['velocity']] };

// The cymbal has no pitch envelope for these to act on
const PITCH_IDS = ['keyTrack', 'pitchDepth'];

const DRIVE: PanelSpec = { title: 'Drive', header: { id: 'driveType', width: 72 }, controls: [['driveAmount', 'Amount'], ['driveMix', 'Mix']] };
const EQ: PanelSpec = { title: 'EQ', controls: [['eqLowGain'], ['eqMidFreq'], ['eqMidGain'], ['eqHighGain']] };
const OUTPUT: PanelSpec = { title: 'Output', controls: [['clipAmount'], ['outputGain', 'Gain']] };
const CYMBAL_OUTPUT: PanelSpec = { title: 'Output', controls: [['clipAmount'], ['cymbalWidth'], ['outputGain', 'Gain']] };

// The bottom row's panels, by instrument
const SOUND_PANELS: PanelSpec[][] = [
  [
    { title: 'Sub', controls: [['subLevel', 'Level'], ['subHarmonics'], ['subPhase']] },
    { title: 'Click', header: { id: 'clickType', width: 84 }, controls: [['clickLevel', 'Level'], ['clickTone', 'Tone'], ['clickDecay', 'Decay'], ['clickPitch', 'Pitch']] },
    DRIVE, EQ, OUTPUT,
  ],
  [
    { title: 'Body', controls: [['snareBodyLevel', 'Level'], ['snareBodyHarmonics', 'Harmonics']] },
    { title: 'Noise', controls: [['snareNoiseLevel', 'Level'], ['snareNoiseLowCut', 'Low Cut'], ['snareNoiseHighCut', 'High Cut']] },
    { title: 'Snap', header: { id: 'snareSnapType', width: 84 }, controls: [['snareSnapLevel', 'Level'], ['snareSnapTone', 'Tone'], ['snareSnapDecay', 'Decay'], ['snareSnapPitch', 'Pitch']] },
    DRIVE, EQ, OUTPUT,
  ],
  [
    { title: 'Metal', controls: [['cymbalMetalLevel', 'Level'], ['cymbalMetalTone', 'Tone'], ['cymbalMetalRing', 'Ring']] },
    { title: 'Noise', controls: [['cymbalNoiseLevel', 'Level'], ['cymbalNoiseLowCut', 'Low Cut'], ['cymbalNoiseHighCut', 'High Cut']] },
    DRIVE, EQ, CYMBAL_OUTPUT,
  ],
];

// Every parameter the preview depends on
const PREVIEW_IDS = [
  'instrument',
  ...new Set([GLOBAL, ...SOUND_PANELS.flat()].flatMap(({ controls, header }) => [...controls.map(([id]) => id), ...(header ? [header.id] : [])])),
];

// Nearest note, with middle C as C4 (so 43.65 Hz is F1), as juce::MidiMessage::getMidiNoteName
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName =(hz: number) => {
  const note = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
};

const percent = (gain: number) => `${Math.round(gain * 100)}%`;

// Pitch envelopes read in Hz and note names, level envelopes as percentages
const useFormats = (backend: DrumsBackend) => {
  const isPitch = useCallback((envelope: number) => backend.envelopes[envelope]?.scale === 'logarithmic', [backend]);

  const formatValue = useCallback((envelope: number, value: number) => (isPitch(envelope) ? `${hertzText(value)}  ${noteName(value)}` : percent(value)), [isPitch]);

  const formatGridValue = useCallback(
    (envelope: number, value: number) => {
      if (!isPitch(envelope)) return percent(value);
      return value >= 1000 ? `${Math.round(value / 1000)}k` : `${Math.round(value)}`;
    },
    [isPitch]
  );

  return { formatValue, formatGridValue };
};

// Panel minimum widths measure the title, so lay out again once Orbitron has loaded
function useFontsLoaded() {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    document.fonts?.ready.then(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, []);
  return loaded;
}

// Re-renders the hit when the sound, the note or the view changes
function usePreview(backend: DrumsBackend, note: number, viewSeconds: number) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    const changed = () => setChanges((count) => count + 1);
    const unsubscribes = [
      ...PREVIEW_IDS.map((id) => backend.subscribe(id, changed)),
      ...backend.envelopes.map((_, index) => backend.subscribeEnvelope(index, changed)),
    ];
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [backend]);

  // Rendered no more often than this while a knob or a node is dragged, and the last change always is
  const lowPower = useLowPowerUi();
  const asked = useRef({ at: -Infinity, count: 0 });

  useEffect(() => {
    const between = (1000 * (lowPower ? LOW_POWER_TICKS_PER_DRAW : 1)) / PREVIEWS_PER_SECOND;
    const timer = setTimeout(() => {
      const request = ++asked.current.count;
      asked.current.at = performance.now();
      // An answer overtaken by a later request isn't shown
      backend.preview(note, Math.min(viewSeconds, MAX_PREVIEW_SECONDS)).then((next) => request === asked.current.count && setPreview(next));
    }, Math.max(0, asked.current.at + between - performance.now()));
    return () => clearTimeout(timer);
  }, [backend, note, viewSeconds, changes, lowPower]);

  return preview;
}

const layoutOf = (spec: PanelSpec, box: Rect) =>
  panelLayout(box, spec.controls.length, { columns: spec.columns, headerWidth: spec.header?.width, headerInset: spec.header?.inset });

// A knob no wider than knobWidth, in the middle of its cell: a row's knobs are one size whatever its panels' widths
function ParamPanel({ backend, spec, box, hasPitch, knobWidth = Infinity }: { backend: DrumsBackend; spec: PanelSpec; box: Rect; hasPitch: boolean; knobWidth?: number }) {
  const layout = layoutOf(spec, box);
  const knobBox = (cell: Rect) => {
    const width = Math.min(cell.width, knobWidth);
    return { ...cell, left: cell.left + centred(cell.width, width), width };
  };
  const enabled = (id: string) => hasPitch || !PITCH_IDS.includes(id);
  const Header = spec.header?.toggle ? Toggle : ChoiceBox;

  return (
    <>
      <Panel title={spec.title} box={box} />
      {spec.header && <Header backend={backend} id={spec.header.id} box={layout.header} enabled={enabled(spec.header.id)} />}
      {spec.controls.map(([id, label], i) => (
        <Knob key={id} backend={backend} id={id} label={label} box={knobBox(layout.controls[i]!)} enabled={enabled(id)} />
      ))}
    </>
  );
}

// Holds the hits, so one redraws the pad and not the editor
function HitPad({ backend }: { backend: DrumsBackend }) {
  return <TriggerPad text="Hit" box={BOXES.pad} hits={useHits(backend)} onTrigger={backend.audition} />;
}

// The audition loop's pattern and switch, under the pad
function LoopControls({ backend }: { backend: DrumsBackend }) {
  const [loop, setLoop] = useState(backend.getLoop);

  const change = (next: Loop) => {
    setLoop(next);
    backend.setLoop(next);
  };

  return (
    <>
      <Select
        label="Loop pattern"
        choices={backend.patterns}
        current={loop.pattern}
        onSelect={(pattern) => change({ ...loop, pattern })}
        box={BOXES.loopPattern}
      />
      <TextButton text="Loop" toggled={loop.on} box={BOXES.loopButton}onClick={() => change({ ...loop, on: !loop.on })} />
    </>
  );
}


// Small above large, the instruments to their right
function HeaderTitle({ backend, bounds }: { backend: DrumsBackend; bounds: Rect }) {
  const { textWidth, largeHeight, inset, switchWidth, switchHeight } = TITLE_LAYOUT;
  const text = { left: bounds.left + 4, top: bounds.top + inset, width: textWidth, height: bounds.height - 2 * inset };
  const switchBox = { left: bounds.left + textWidth, top: bounds.top + centred(bounds.height, switchHeight), width: switchWidth, height: switchHeight };

  return (
    <>
      <h1 aria-label="SAMPLEREALM DRUMS">
        <Text style={{ ...text, height: SMALL_LINE_HEIGHT }} size={SMALL_FONT_HEIGHT} bold dim bottom>
          SAMPLEREALM
        </Text>
        <Text style={{ ...text, top: text.top + SMALL_LINE_HEIGHT, height: text.height - SMALL_LINE_HEIGHT }} size={largeHeight} bold>
          DRUMS
        </Text>
      </h1>
      <ChoiceTabs backend={backend} id="instrument" box={switchBox} />
    </>
  );
}

export const Editor = memo(function Editor({ backend }: { backend: DrumsBackend }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const { prompt, overlay } = usePrompt();
  const manual = useManual(manualText);
  const { value: instrumentValue } = useParam(backend, 'instrument');
  const instrument = Math.round(instrumentValue);
  const { value: length } = useParam(backend, 'length');
  const fontsLoaded = useFontsLoaded();
  const { formatValue, formatGridValue } = useFormats(backend);
  const curves = CURVES[instrument]!;
  const [envelope, setEnvelope] = useState(curves[0]!.envelope);
  const [view, setView] = useState(0.5);

  // Switching instrument edits its first curve
  useEffect(() => setEnvelope(CURVES[instrument]![0]!.envelope), [instrument]);

  // A hit on another note redraws the editor, which then reads it
  const [, setHitNote] = useState(backend.lastNote);
  useEffect(() => backend.onHit(setHitNote), [backend]);

  // Where the last note played (and the Hit pad) settles; the instrument keeps its own
  const note = backend.lastNote();
  const preview = usePreview(backend, note, view);

  const panels = SOUND_PANELS[instrument]!;
  const rowBoxes = layOutRow(
    panels.map(({ title, controls, header }) => ({
      numControls: controls.length,
      minimumWidth: minimumWidth(title, controls.map(([id, label]) => label ?? backend.param(id).name), header?.width),
    })),
    BOXES.panelRow,
    PANEL_GAP
  );
  const rowKnobWidth = Math.min(...panels.map((panel, i) => layoutOf(panel, rowBoxes[i]!).controls[0]!.width));

  const hasPitch = instrument !== 2;

  return (
    <EditorRootContext.Provider value={root}>
    <div
      ref={setRoot}
      className="editor-backdrop relative overflow-hidden bg-background select-none"
      style={{ width: EDITOR_WIDTH, height: EDITOR_HEIGHT }}
      data-fonts={fontsLoaded}
      data-instrument={instrument}
      onContextMenu={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
    >
      <HeaderBar
        title={(bounds) => <HeaderTitle backend={backend} bounds={bounds} />}
        width={EDITOR_WIDTH}
        layout={HEADER_LAYOUT}
        backend={backend}
        prompt={prompt}
        showManual={manual.showManual}
        meter={(box) => <LevelMeter backend={backend} x={box.left} y={box.top + centred(box.height, METER.height)} width={METER.width} height={METER.height} />}
      />

      <EnvelopeEditor
        backend={backend}
        box={BOXES.envelopeEditor}
        curves={curves}
        envelope={curves.some((curve) => curve.envelope === envelope) ? envelope : curves[0]!.envelope}
        onSelect={setEnvelope}
        timeScale={Math.max(length, 0.01)}
        preview={preview}
        caption={preview && preview.tailHz > 0 ? { accent: noteName(preview.tailHz), rest: `${hertzText(preview.tailHz)} · tail` } : undefined}
        formatValue={formatValue}
        formatGridValue={formatGridValue}
        onViewChange={setView}
      />

      <ParamPanel backend={backend} spec={GLOBAL} box={BOXES.global} hasPitch={hasPitch} />
      <Panel title="Audition" box={BOXES.audition} />
      <HitPad backend={backend} />
      <StepRow backend={backend} box={BOXES.steps} readout={BOXES.stepReadout} />
      <LoopControls backend={backend} />

      {panels.map((spec, i) => (
        <ParamPanel key={`${instrument}-${spec.title}`} backend={backend} spec={spec} box={rowBoxes[i]!} hasPitch={hasPitch} knobWidth={rowKnobWidth} />
      ))}

      {overlay}
      {manual.overlay}
    </div>
    </EditorRootContext.Provider>
  );
});
