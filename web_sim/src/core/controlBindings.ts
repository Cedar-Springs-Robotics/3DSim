export type BindableActionId =
  | 'intake'
  | 'shootSpeaker'
  | 'scoreAmp'
  | 'smartAction'
  | 'precisionSlow'
  | 'toggleMode'
  | 'cycleDriveMode'
  | 'toggleFieldRelative'
  | 'resetField'
  | 'restartDrill'
  | 'toggleTraining'
  | 'toggleMatch'
  | 'toggleBotConfig'
  | 'toggleMiniMap'
  | 'toggleMultiplayer'
  | 'cameraRobot'
  | 'cameraOverhead';

export type ControlActionCategory = 'actions' | 'robot' | 'views';

export interface ActionBinding {
  key: string | null;
  gamepadButton: number | null;
}

export type ControlBindings = Record<BindableActionId, ActionBinding>;

export interface ActionMetadata {
  id: BindableActionId;
  label: string;
  category: ControlActionCategory;
  description: string;
  defaultBinding: ActionBinding;
}

export const ACTION_METADATA: ReadonlyArray<ActionMetadata> = [
  // Robot Actions
  {
    id: 'intake',
    label: 'Intake Note',
    category: 'actions',
    description: 'Pick up nearest floor Note within intake range',
    defaultBinding: { key: 'KeyZ', gamepadButton: 0 },
  },
  {
    id: 'shootSpeaker',
    label: 'Shoot Speaker',
    category: 'actions',
    description: 'Launch carried Note into your alliance Speaker',
    defaultBinding: { key: 'KeyX', gamepadButton: 1 },
  },
  {
    id: 'scoreAmp',
    label: 'Score Amp',
    category: 'actions',
    description: 'Deposit carried Note into your alliance Amp',
    defaultBinding: { key: 'KeyC', gamepadButton: 2 },
  },
  {
    id: 'smartAction',
    label: 'Smart Action',
    category: 'actions',
    description: 'Context-aware Intake, Speaker shot, or Amp score',
    defaultBinding: { key: 'Space', gamepadButton: 5 },
  },
  {
    id: 'precisionSlow',
    label: 'Precision Slow (Hold)',
    category: 'actions',
    description: 'Hold to scale drive speed to 35% for tight alignment',
    defaultBinding: { key: 'ShiftLeft', gamepadButton: 4 },
  },

  // Drivetrain & Simulation Controls
  {
    id: 'toggleFieldRelative',
    label: 'Toggle Field-Relative',
    category: 'robot',
    description: 'Switch Swerve between Field-Relative and Robot-Relative',
    defaultBinding: { key: 'KeyF', gamepadButton: 3 },
  },
  {
    id: 'cycleDriveMode',
    label: 'Cycle Drive Mode',
    category: 'robot',
    description: 'Switch between Swerve, Arcade, and Tank drivetrains',
    defaultBinding: { key: 'KeyG', gamepadButton: 8 },
  },
  {
    id: 'toggleMode',
    label: 'Physics / Visual Mode',
    category: 'robot',
    description: 'Toggle Rapier3D Physics Interaction vs Visual-Only mode',
    defaultBinding: { key: 'KeyP', gamepadButton: null },
  },
  {
    id: 'resetField',
    label: 'Reset Field / Robot',
    category: 'robot',
    description: 'Reset robot pose and field game pieces',
    defaultBinding: { key: 'Backspace', gamepadButton: 9 },
  },
  {
    id: 'restartDrill',
    label: 'Restart Active Drill',
    category: 'robot',
    description: 'Restart the current Training Drill immediately',
    defaultBinding: { key: 'Enter', gamepadButton: 12 },
  },

  // Cameras & HUD Panels
  {
    id: 'cameraRobot',
    label: 'Robot POV Camera',
    category: 'views',
    description: 'Switch to robot-mounted first-person camera',
    defaultBinding: { key: 'KeyR', gamepadButton: 14 },
  },
  {
    id: 'cameraOverhead',
    label: 'Overhead Orbit Camera',
    category: 'views',
    description: 'Switch to overhead free-orbit arena camera',
    defaultBinding: { key: 'Digit0', gamepadButton: 15 },
  },
  {
    id: 'toggleTraining',
    label: 'Training Drills Drawer',
    category: 'views',
    description: 'Open or close Driver Training Drills & Leaderboard',
    defaultBinding: { key: 'KeyT', gamepadButton: null },
  },
  {
    id: 'toggleMatch',
    label: 'FRC Match Panel',
    category: 'views',
    description: 'Open or close Autonomous & Match Simulator panel',
    defaultBinding: { key: 'KeyM', gamepadButton: null },
  },
  {
    id: 'toggleBotConfig',
    label: 'Bot Config & Settings',
    category: 'views',
    description: 'Open or close Drivetrain, Speed, CAD & Input settings',
    defaultBinding: { key: 'KeyB', gamepadButton: null },
  },
  {
    id: 'toggleMiniMap',
    label: '2D Field Radar Mini-Map',
    category: 'views',
    description: 'Show or hide the 2D overhead radar minimap',
    defaultBinding: { key: 'KeyN', gamepadButton: null },
  },
  {
    id: 'toggleMultiplayer',
    label: '3v3 Multiplayer Lobby',
    category: 'views',
    description: 'Open or close 3v3 Multiplayer room lobby',
    defaultBinding: { key: 'KeyL', gamepadButton: null },
  },
];

export const ACTION_METADATA_BY_ID: ReadonlyMap<BindableActionId, ActionMetadata> = new Map(
  ACTION_METADATA.map((m) => [m.id, m]),
);

export const BINDABLE_ACTION_IDS: ReadonlyArray<BindableActionId> = ACTION_METADATA.map((m) => m.id);

export const DEFAULT_CONTROL_BINDINGS: ControlBindings = ACTION_METADATA.reduce(
  (acc, meta) => {
    acc[meta.id] = {
      key: meta.defaultBinding.key,
      gamepadButton: meta.defaultBinding.gamepadButton,
    };
    return acc;
  },
  {} as ControlBindings,
);

const VALID_KEY_CODE_RE = /^[A-Za-z0-9]{1,24}$/;
const RESERVED_KEYS = new Set(['Escape']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isValidKeyCode(code: unknown): code is string {
  return typeof code === 'string' && VALID_KEY_CODE_RE.test(code) && !RESERVED_KEYS.has(code);
}

export function isValidGamepadButton(btn: unknown): btn is number {
  return typeof btn === 'number' && Number.isInteger(btn) && btn >= 0 && btn <= 31;
}

export function cloneControlBindings(bindings: ControlBindings): ControlBindings {
  const out = {} as ControlBindings;
  for (const id of BINDABLE_ACTION_IDS) {
    const b = bindings[id] ?? DEFAULT_CONTROL_BINDINGS[id];
    out[id] = {
      key: b.key,
      gamepadButton: b.gamepadButton,
    };
  }
  return out;
}

export function sanitizeControlBindings(
  raw: Partial<Record<string, unknown>> | null | undefined,
): ControlBindings {
  const out = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }

  for (const id of BINDABLE_ACTION_IDS) {
    if (FORBIDDEN_KEYS.has(id) || !Object.prototype.hasOwnProperty.call(raw, id)) {
      continue;
    }
    const entry = raw[id];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(obj, 'key')) {
      if (obj.key === null) {
        out[id].key = null;
      } else if (isValidKeyCode(obj.key)) {
        out[id].key = obj.key;
      }
    }
    if (Object.prototype.hasOwnProperty.call(obj, 'gamepadButton')) {
      if (obj.gamepadButton === null) {
        out[id].gamepadButton = null;
      } else if (isValidGamepadButton(obj.gamepadButton)) {
        out[id].gamepadButton = obj.gamepadButton;
      }
    }
  }

  return out;
}

export function hasCustomControlBindings(bindings: ControlBindings): boolean {
  for (const id of BINDABLE_ACTION_IDS) {
    const cur = bindings[id];
    const def = DEFAULT_CONTROL_BINDINGS[id];
    if (!cur) continue;
    if (cur.key !== def.key || cur.gamepadButton !== def.gamepadButton) {
      return true;
    }
  }
  return false;
}

export function reassignBinding(
  current: ControlBindings,
  actionId: BindableActionId,
  slot: 'key' | 'gamepadButton',
  value: string | number | null,
): { bindings: ControlBindings; clearedActionId: BindableActionId | null } {
  const next = cloneControlBindings(current);
  let clearedActionId: BindableActionId | null = null;

  if (slot === 'key') {
    const sanitized = value === null ? null : isValidKeyCode(value) ? value : next[actionId].key;
    if (sanitized !== null) {
      for (const id of BINDABLE_ACTION_IDS) {
        if (id !== actionId && next[id].key === sanitized) {
          next[id].key = null;
          if (clearedActionId === null) clearedActionId = id;
        }
      }
    }
    next[actionId].key = sanitized;
  } else {
    const sanitized =
      value === null ? null : isValidGamepadButton(value) ? value : next[actionId].gamepadButton;
    if (sanitized !== null) {
      for (const id of BINDABLE_ACTION_IDS) {
        if (id !== actionId && next[id].gamepadButton === sanitized) {
          next[id].gamepadButton = null;
          if (clearedActionId === null) clearedActionId = id;
        }
      }
    }
    next[actionId].gamepadButton = sanitized;
  }

  return { bindings: next, clearedActionId };
}

const KEY_CODE_LABELS: Record<string, string> = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ShiftRight: 'R-Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'R-Ctrl',
  AltLeft: 'Alt',
  AltRight: 'R-Alt',
  Backspace: '⌫',
  Enter: 'Enter',
  NumpadEnter: 'NumEnter',
  Tab: 'Tab',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Delete: 'Del',
  Insert: 'Ins',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  CapsLock: 'Caps',
};

export function formatKeyCode(code: string | null): string {
  if (!code) return 'Unbound';
  if (KEY_CODE_LABELS[code]) return KEY_CODE_LABELS[code];
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad') && code.length === 7) {
    return `Num${code.slice(6)}`;
  }
  return code;
}

const GAMEPAD_BUTTON_LABELS: Record<number, string> = {
  0: 'A / Cross (B0)',
  1: 'B / Circle (B1)',
  2: 'X / Square (B2)',
  3: 'Y / Triangle (B3)',
  4: 'LB / L1 (B4)',
  5: 'RB / R1 (B5)',
  6: 'LT / L2 (B6)',
  7: 'RT / R2 (B7)',
  8: 'Back (B8)',
  9: 'Start (B9)',
  10: 'L3 (B10)',
  11: 'R3 (B11)',
  12: 'D-Pad Up (B12)',
  13: 'D-Pad Down (B13)',
  14: 'D-Pad Left (B14)',
  15: 'D-Pad Right (B15)',
};

export function formatGamepadButton(index: number | null): string {
  if (index === null || index === undefined || !Number.isInteger(index) || index < 0) {
    return 'Unbound';
  }
  return GAMEPAD_BUTTON_LABELS[index] ?? `Button ${index}`;
}
