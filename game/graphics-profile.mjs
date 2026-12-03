// Masked vendor names and generic "Radeon Graphics" labels cover multiple
// device classes. Only classify identifiers that identify a known family.
export function rendererClass(name) {
  if (/swiftshader|llvmpipe|microsoft basic render driver/i.test(name)) return 'software';
  if (/intel.*(?:\b(?:HD|UHD) Graphics|\bIris\b)|radeon.*\b(?:610M|660M|680M|740M|760M|780M|880M|890M)\b/i.test(name) ||
      /radeon.*\(0x0*164e\)/i.test(name)) return 'integrated';
  return 'other';
}

export function renderBudget(quality, deviceClass) {
  const reduced = quality === 'balanced' || (quality !== 'full' && deviceClass !== 'other');
  return reduced ? 1280 * 720 : 2000000;
}
