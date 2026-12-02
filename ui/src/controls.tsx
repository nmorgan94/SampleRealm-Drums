// Drums' controls: the shared slider at its sizes with an outline knob, and its own buttons, tabs, toggle and choice box
import { juceHeight } from '@samplerealm/modules/editor/fonts.ts';
import { useParam } from '@samplerealm/modules/editor/hooks.ts';
import { arcPath, LabeledSlider, pointAt, ROTARY_END, ROTARY_START, type RotaryProps } from '@samplerealm/modules/editor/LabeledSlider.tsx';
import type { Rect } from '@samplerealm/modules/editor/layout.ts';
import { useMenu } from '@samplerealm/modules/editor/Menu.tsx';
import type { DrumsBackend } from './backend.ts';

// A knob's name: the height of its box, and of its text
const LABEL_HEIGHT = 18;
export const NAME_HEIGHT = 12.5;

const LABEL_CLASS = 'text-dim whitespace-nowrap font-normal';

// No body: a faint track, the value's arc in the instrument's colour from where the value starts, and a tick
function RotaryGraphic({ width, height, proportion, param, enabled }: RotaryProps & { enabled: boolean }) {
  const radius = Math.max(0, Math.min(width, height) - 14) / 2;
  const cx = width / 2;
  const cy = height / 2;
  const angle = ROTARY_START + proportion * (ROTARY_END - ROTARY_START);
  // Symmetric ranges (tune, EQ gain) fill from the centre
  const isBipolar = param.min < 0 && param.min === -param.max;
  const fromAngle = isBipolar ? 0.5 * (ROTARY_START + ROTARY_END) : ROTARY_START;
  const [x1, y1] = pointAt(cx, cy, radius * 0.42, angle);
  const [x2, y2] = pointAt(cx, cy, radius * 0.8, angle);

  if (radius <= 0) return null;

  return (
    <svg width={width} height={height} aria-hidden>
      <path d={arcPath(cx, cy, radius, ROTARY_START, ROTARY_END)} stroke="var(--color-fg)" strokeOpacity={0.16} strokeWidth={1.25} strokeLinecap="round" fill="none" />
      {enabled && Math.abs(angle - fromAngle) > 1e-3 && (
        <path d={arcPath(cx, cy, radius, Math.min(fromAngle, angle), Math.max(fromAngle, angle))} stroke="var(--color-accent)" strokeWidth={1.75} strokeLinecap="round" fill="none" />
      )}
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--color-fg)" strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
}

const EnabledRotary = (props: RotaryProps) => <RotaryGraphic {...props} enabled />;
const DisabledRotary = (props: RotaryProps) => <RotaryGraphic {...props} enabled={false} />;

// Greyed out when disabled, and out of reach of the mouse and the keys. React 18 takes inert as text
const placed = (box: Rect, enabled: boolean) => ({ style: { ...box, opacity: enabled ? 1 : 0.3 }, inert: enabled ? undefined : '' });

interface ControlProps {
  backend: DrumsBackend;
  id: string;
  box: Rect;
  enabled?: boolean;
}

// The shared LabeledSlider for a parameter, at Drums' sizes and with its value text. Named as the parameter is, unless given a label
export function Knob({ backend, id, label, box, enabled = true }: ControlProps & { label?: string }) {
  return (
    <div className="absolute" {...placed(box, enabled)}>
      <LabeledSlider
        backend={backend}
        id={id}
        label={(label ?? backend.param(id).name).toLowerCase()}
        width={box.width}
        height={box.height}
        rotary={enabled ? EnabledRotary : DisabledRotary}
        labelClassName={LABEL_CLASS}
        nameHeight={NAME_HEIGHT}
        labelHeight={LABEL_HEIGHT}
        valueOnHover
        valueText={backend.formatValue}
        parseText={backend.parseValue}
      />
    </div>
  );
}

//==============================================================================
// A word on its own, in the instrument's colour when it's the one that's on
const wordColour = (on: boolean) => (on ? 'text-accent' : 'text-dim hover:text-fg');

// A switch in a box, lit in the instrument's colour when on
export function TextButton({ text, toggled, box, onClick }: { text: string; toggled: boolean; box: Rect; onClick(): void }) {
  return (
    <button
      type="button"
      aria-pressed={toggled}
      className={`absolute cursor-pointer rounded-lg border px-1 whitespace-nowrap lowercase ${toggled ? 'border-accent/60 bg-accent/15 text-accent' : 'border-line bg-widget text-fg/75 hover:text-fg'}`}
      style={{ ...box, fontSize: juceHeight(14) }}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

//==============================================================================
// A choice parameter's values as words in a row, the current one in the instrument's colour with a dot under it
export function ChoiceTabs({ backend, id, box }: { backend: DrumsBackend; id: string; box: Rect }) {
  const { value, commit, param } = useParam(backend, id);
  const width = Math.trunc(box.width / param.choices.length);

  return (
    <div role="radiogroup" aria-label={param.name}>
      {param.choices.map((choice, index) => {
        const current = Math.round(value) === index;
        return (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={current}
            className={`absolute cursor-pointer lowercase ${wordColour(current)}`}
            style={{ left: box.left + index * width, top: box.top, width, height: box.height, fontSize: juceHeight(16) }}
            onClick={() => commit(index)}
          >
            {choice}
            {current && <span className="absolute bottom-0 left-1/2 size-[3px] -translate-x-1/2 rounded-full bg-accent" />}
          </button>
        );
      })}
    </div>
  );
}

// An on/off parameter as its name, lit when on
export function Toggle({ backend, id, box, enabled = true }: ControlProps) {
  const { value, commit, param } = useParam(backend, id);
  const on = value >= 0.5;

  return (
    <div className="absolute" {...placed(box, enabled)}>
      <button
        type="button"
        aria-pressed={on}
        className={`absolute inset-0 cursor-pointer text-right whitespace-nowrap lowercase ${wordColour(on)}`}
        style={{ fontSize: juceHeight(13.5) }}
        onClick={() => commit(on ? 0 : 1)}
      >
        {param.name}
      </button>
    </div>
  );
}

interface SelectProps {
  // For screen readers
  label: string;
  choices: readonly string[];
  current: number;
  onSelect(index: number): void;
  box: Rect;
  // The words against the box's right edge, as in a panel's header
  right?: boolean;
}

const ARROW_STEPS: Record<string, number> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

// The current choice and an arrow, which open a menu of the choices. The arrow keys step through them
export function Select({ label, choices, current, onSelect, box, right = false }: SelectProps) {
  const menu = useMenu();

  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        className={`absolute flex cursor-pointer items-center gap-1.5 text-fg/75 lowercase hover:text-fg ${right ? 'justify-end' : ''}`}
        style={{ ...box, fontSize: juceHeight(13.5) }}
        onKeyDown={(e) => {
          const next = current + (ARROW_STEPS[e.key] ?? 0);
          if (next === current || next < 0 || next >= choices.length) return;
          e.preventDefault();
          onSelect(next);
        }}
        onClick={(e) =>
          menu.open(
            e.currentTarget,
            choices.map((choice, index) => ({ kind: 'item', label: choice, ticked: index === current, onSelect: () => onSelect(index) }))
          )
        }
      >
        <span className="overflow-hidden text-ellipsis whitespace-nowrap">{choices[current]}</span>
        <svg className="shrink-0" width={8} height={6} viewBox="0 0 8 6" aria-hidden>
          <path d="M 0.5 1 L 4 4.5 L 7.5 1" stroke="currentColor" strokeOpacity={0.7} strokeWidth={1.25} fill="none" />
        </svg>
      </button>
      {menu.element}
    </>
  );
}

// A Select listing a choice parameter's values
export function ChoiceBox({ backend, id, box }: { backend: DrumsBackend; id: string; box: Rect }) {
  const { value, commit, param } = useParam(backend, id);

  return <Select right label={param.name} choices={param.choices} current={Math.round(value)} onSelect={commit} box={box} />;
}
