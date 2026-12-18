import { hexToRgb, rgbToLab } from './color.js';

export const PRESETS = [
  // photo: the colour step picks these colours from the open pattern's photo (src/core/photo-palette.js); the fixed
  // colours here are only the fallback when there is no photo to pick from.
  { name: '도안 사진 배색 예시', photo: true, colors: ['#f0eadc', '#a9c8de', '#8c7b6b', '#c6423a', '#4a4e78', '#2e2a26'] },
  { name: '라일락·브라운', colors: ['#f2e9d7', '#c4b4da', '#d9823b', '#b08a5a', '#5a3d2e', '#2b211b'] },
  { name: '숲', colors: ['#eef0e2', '#c9d6a3', '#97a86b', '#6b7f4a', '#3f4f35', '#23291e'] },
];

// Lightest source group gets colors[0], next lightest colors[1], ...; cycles past the end.
export function applyPreset(project, preset) {
  const order = project.groups
    .map((g, i) => ({ i, L: rgbToLab(g.source)[0] }))
    .sort((a, b) => b.L - a.L || a.i - b.i);
  const colorOf = new Array(project.groups.length);
  order.forEach((o, rank) => { colorOf[o.i] = preset.colors[rank % preset.colors.length]; });
  return { ...project, groups: project.groups.map((g, i) => ({ ...g, color: colorOf[i] })), updatedAt: Date.now() };
}
