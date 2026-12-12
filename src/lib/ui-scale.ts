/**
 * Interface text scale. Stored locally and applied to the root element so
 * rem-based typography follows the choice; the range is deliberately modest.
 */
const KEY = "souzi-ui-scale";
export const UI_SCALE_MIN = 85;
export const UI_SCALE_MAX = 140;
export const UI_SCALE_STEP = 5;

export function loadUiScale(): number {
  try {
    const value = Number(localStorage.getItem(KEY));
    if (Number.isFinite(value) && value >= UI_SCALE_MIN && value <= UI_SCALE_MAX) {
      return value;
    }
  } catch {
    // storage unavailable
  }
  return 100;
}

export function applyUiScale(scale = loadUiScale()): void {
  // styles.css uses 112.5% (18px) as the design baseline; 100 must keep it.
  document.documentElement.style.fontSize = `${(scale / 100) * 112.5}%`;
}

export function saveUiScale(scale: number): void {
  const clamped = Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(scale)));
  try {
    localStorage.setItem(KEY, String(clamped));
  } catch {
    // storage unavailable
  }
  applyUiScale(clamped);
}
