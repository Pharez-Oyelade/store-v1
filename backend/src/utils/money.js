/**
 * Monetary rounding & integer-kobo helpers to prevent IEEE-754 floating-point drift.
 */

export function roundNaira(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function toKobo(naira) {
  return Math.round(roundNaira(naira) * 100);
}

export function fromKobo(kobo) {
  const num = Number(kobo);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num) / 100;
}
