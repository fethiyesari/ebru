// Earth and mineral pigments traditionally used in ebru.
export const PAINTS = [
  { name: 'Indigo', color: '#2b3a67' },
  { name: 'Red ochre', color: '#9e3b2c' },
  { name: 'Yellow ochre', color: '#d4a72c' },
  { name: 'Earth green', color: '#4f6b3a' },
  { name: 'Umber', color: '#6b4a2f' },
  { name: 'Rose madder', color: '#b86b6b' },
  { name: 'Lamp black', color: '#2a2724' },
  { name: 'Chalk white', color: '#efe9dc' },
];

// Size (gum tragacanth) water in a pale tank.
export const WATER_COLOR = '#cdc6b5';

export function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}
