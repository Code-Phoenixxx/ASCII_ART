export const RAMPS: Record<string, { label: string; chars: string }> = {
  detailed: { label: 'Detailed (26 levels)', chars: '@#W$9876543210?!abc;:+=-,._ ' },
  classic:  { label: 'Classic (10 levels)',  chars: '@%#*+=-:. ' },
  blocks:   { label: 'Blocky (5 levels)',    chars: '█▓▒░ ' },
};
export const DEFAULT_RAMP = RAMPS.detailed.chars;
