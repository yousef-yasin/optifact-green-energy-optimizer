import type { ScenarioConfig } from "./types";

/** Scenario presets offered in the Optimization workspace (source-independent). */
export const PRESETS: ScenarioConfig[] = [
  { name: "Balanced", weights: { cost: 0.35, energy: 0.3, waste: 0.2, peak: 0.15 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 30, workers: 8 },
  { name: "Cost first", weights: { cost: 0.7, energy: 0.1, waste: 0.1, peak: 0.1 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 30, workers: 8 },
  { name: "Peak shaving", weights: { cost: 0.25, energy: 0.15, waste: 0.1, peak: 0.5 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 45, workers: 8 },
  { name: "Low waste", weights: { cost: 0.15, energy: 0.15, waste: 0.6, peak: 0.1 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 30, workers: 8 },
  { name: "Demand surge +15%", weights: { cost: 0.35, energy: 0.3, waste: 0.2, peak: 0.15 }, demandMultiplier: 1.15, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 60, workers: 8 },
];

