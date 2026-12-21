export function estimateMeals(portions: number, size: number): number {
  return portions > 0 ? Math.max(0.5, Math.round(portions / size * 2) / 2) : 0
}
