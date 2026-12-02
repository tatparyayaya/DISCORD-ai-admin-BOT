const NAMED_COLORS = {
  // Standard & Discord palette
  default: 0x000000,
  aqua: 0x1abc9c,
  cyan: 0x00ffff,
  teal: 0x008080,
  green: 0x57f287,
  emerald: 0x2ecc71,
  darkgreen: 0x1f8b4c,
  blue: 0x3498db,
  darkblue: 0x206694,
  navy: 0x000080,
  blurple: 0x5865f2,
  indigo: 0x4b0082,
  purple: 0x9b59b6,
  violet: 0x8e44ad,
  magenta: 0xe91e63,
  pink: 0xff69b4,
  hotpink: 0xff1493,
  gold: 0xf1c40f,
  yellow: 0xfee75c,
  orange: 0xe67e22,
  darkorange: 0xa84300,
  red: 0xed4245,
  crimson: 0xdc143c,
  darkred: 0x992d22,
  white: 0xffffff,
  silver: 0xbdc3c7,
  grey: 0x95a5a6,
  gray: 0x95a5a6,
  darkgrey: 0x607d8b,
  darkgray: 0x607d8b,
  black: 0x010101,

  // Common Hindi / Hinglish color words
  laal: 0xed4245,
  lal: 0xed4245,
  neela: 0x3498db,
  nila: 0x3498db,
  hara: 0x57f287,
  peela: 0xfee75c,
  pila: 0xfee75c,
  kaala: 0x010101,
  kala: 0x010101,
  safed: 0xffffff,
  gulabi: 0xff69b4,
  baingani: 0x9b59b6,
  narangi: 0xe67e22,
  sunehra: 0xf1c40f,
};

/**
 * Parses a color name, hex string (#RRGGBB / RRGGBB / 0xRRGGBB), or integer into a Discord 24-bit color integer.
 * Returns null if invalid or empty.
 *
 * @param {string | number | undefined | null} input
 * @returns {number | null}
 */
export function parseColor(input) {
  if (input === undefined || input === null || input === '') return null;

  if (typeof input === 'number' && Number.isInteger(input)) {
    return input >= 0 && input <= 0xffffff ? input : null;
  }

  const normalized = String(input).trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!normalized) return null;

  if (Object.hasOwn(NAMED_COLORS, normalized)) {
    return NAMED_COLORS[normalized];
  }

  const hexMatch = normalized.match(/^(?:#|0x)?([0-9a-f]{6})$/i);
  if (hexMatch) {
    return Number.parseInt(hexMatch[1], 16);
  }

  return null;
}

/**
 * Formats a Discord integer color to #RRGGBB hex string.
 * @param {number | undefined | null} colorInt
 * @returns {string}
 */
export function formatHexColor(colorInt) {
  if (typeof colorInt !== 'number' || colorInt <= 0) return '#000000';
  return `#${colorInt.toString(16).padStart(6, '0').toUpperCase()}`;
}
