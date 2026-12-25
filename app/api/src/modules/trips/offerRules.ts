/** The most waves a region can define, and the most drivers a wave can reach. */
export const MAX_WAVES = 8;
export const MAX_WAVE_SIZE = 50;

/** A usable list of wave sizes: 1 to 8 whole numbers from 1 to 50 that never shrink (each wave widens the circle). */
export function validWaveSizes(sizes: unknown): sizes is number[] {
  if (!Array.isArray(sizes) || sizes.length < 1 || sizes.length > MAX_WAVES) return false;
  return sizes.every((n, i) => Number.isInteger(n) && n >= 1 && n <= MAX_WAVE_SIZE && (i === 0 || n >= sizes[i - 1]));
}

/** Which wave it is after `elapsedSeconds`, and how many drivers (the nearest first) should have been offered the trip by now. */
export function waveTarget(elapsedSeconds: number, waveSeconds: number, sizes: number[]): { wave: number; size: number } {
  const wave = Math.max(0, Math.floor(elapsedSeconds / waveSeconds));
  return { wave, size: sizes[Math.min(wave, sizes.length - 1)] };
}
