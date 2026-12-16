import * as THREE from 'three';

export const DATA_COLORS = {
  reads: '#4f9df7',
  alignment: '#e0533d',
  variants: '#b84fd6',
  annotation: '#3dbb6b',
  reference: '#d9b330',
  log: '#9aa1ab',
  report: '#f08a3c',
  table: '#2bc4c1',
  versions: '#5b6270',
  value: '#e07ab8',
  file: '#b7c0cc',
};

export const KIND_COLORS = {
  process: '#3f7fd8',
  nfcore: '#6a5fd0',
  assertion: '#e0a33a',
  file: '#a0703f',
  param: '#9160d6',
  channel: '#36a89f',
  value: '#808b9a',
};

export const KIND_LABELS = {
  process: 'Local process',
  nfcore: 'nf-core process',
  assertion: 'Assertion gate',
  file: 'File value',
  param: 'Parameter',
  channel: 'Channel value',
  value: 'Other value',
};

export function processKind(node) {
  if (/ASSERT/i.test(node.name) || /ASSERT/i.test(node.ref || '')) return 'assertion';
  if ((node.path || '').includes('nf-core/')) return 'nfcore';
  return 'process';
}

export function hashColor(text, saturation = 0.55, lightness = 0.58) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  const hue = ((h >>> 0) % 360) / 360;
  return new THREE.Color().setHSL(hue, saturation, lightness);
}

export function dataColor(type) {
  return new THREE.Color(DATA_COLORS[type] || DATA_COLORS.file);
}
