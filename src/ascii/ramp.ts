import type { ThemeId } from '../types';

export const RAMPS: Record<string, { label: string; chars: string }> = {
  detailed: { label: 'Detailed (28 levels)', chars: '@#W$9876543210?!abc;:+=-,._ ' },
  portrait: { label: 'Portrait (70 levels)', chars: "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. " },
  classic:  { label: 'Classic (10 levels)',  chars: '@%#*+=-:. ' },
  blocks:   { label: 'Blocky (5 levels)',    chars: '█▓▒░ ' },
};
export const DEFAULT_RAMP = RAMPS.detailed.chars;

export interface ThemePalette {
  label: string;
  bg: string;
  fg: string;
  dark: boolean;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  paper:     { label: 'Paper ink',     bg: '#f4f1ea', fg: '#161616', dark: false },
  terminal:  { label: 'Terminal dark', bg: '#050505', fg: '#ececec', dark: true },
  green:     { label: 'CRT green',     bg: '#040a06', fg: '#43ff9c', dark: true },
  amber:     { label: 'CRT amber',     bg: '#0a0702', fg: '#ffb347', dark: true },
  blueprint: { label: 'Blueprint',     bg: '#0a1f3d', fg: '#dbeeff', dark: true },
};
