// Synthetic reference data mirroring datasets/demo_factory (fictional plant, illustrative tariff).
import type { Downtime, Machine, Material, Order, Product, Routing, Site, TariffPeriod } from "../types";

export const SITE: Site = {
  id: "demo-plastics-plant",
  name: "Polymer Packaging Line",
  sector: "Plastic packaging · injection & blow molding",
  location: "Fictional site · Jordan tariff context",
  currency: "JOD",
  horizonStart: "2026-01-05T00:00:00",
  horizonHours: 72,
  synthetic: true,
  notice: "Synthetic demo data. Fictional plant; results are simulations, not measured savings.",
  tariffNotice: "Illustrative time-of-use tariff — not an official utility rate schedule.",
};

export const MACHINES: Machine[] = [
  { id: "IM-01", name: "Hydraulic Injection Molder 350t", stage: "FORMING", technology: "Hydraulic (legacy)", year: 2009, nominalKw: 80, standbyKw: 9, changeoverKw: 32, initialProduct: "CAP-28-WHT" },
  { id: "IM-02", name: "Servo-Electric Injection Molder 350t", stage: "FORMING", technology: "All-electric servo", year: 2021, nominalKw: 52, standbyKw: 3, changeoverKw: 18, initialProduct: "CTN-500-NAT" },
  { id: "IM-03", name: "Hybrid Injection Molder 250t", stage: "FORMING", technology: "Hybrid servo-hydraulic", year: 2016, nominalKw: 60, standbyKw: 5, changeoverKw: 24, initialProduct: "CAP-38-BLK" },
  { id: "BM-01", name: "Extrusion Blow Molder", stage: "FORMING", technology: "Extrusion blow molding", year: 2014, nominalKw: 95, standbyKw: 12, changeoverKw: 40, initialProduct: "BTL-1L-NAT" },
  { id: "PK-01", name: "Automated Print & Pack Line", stage: "FINISHING", technology: "Automated", year: 2019, nominalKw: 24, standbyKw: 2, changeoverKw: 0, initialProduct: null },
  { id: "PK-02", name: "Semi-Automatic Pack Line", stage: "FINISHING", technology: "Semi-automatic", year: 2012, nominalKw: 14, standbyKw: 1, changeoverKw: 0, initialProduct: null },
];

export const PRODUCTS: Product[] = [
  { id: "CAP-28-WHT", name: "28 mm closure, white", family: "CAP28", massG: 2.6, resin: "PP-H" },
  { id: "CAP-28-BLU", name: "28 mm closure, blue", family: "CAP28", massG: 2.6, resin: "PP-H" },
  { id: "CAP-38-BLK", name: "38 mm closure, black", family: "CAP38", massG: 4.1, resin: "PP-H" },
  { id: "CTN-500-NAT", name: "500 ml food container", family: "CTN500", massG: 21, resin: "PP-H" },
  { id: "CTN-1000-WHT", name: "1 L food container, white", family: "CTN1000", massG: 34, resin: "PP-H" },
  { id: "PAIL-5L-BLU", name: "5 L industrial pail, blue", family: "PAIL5", massG: 190, resin: "HDPE" },
  { id: "BTL-1L-NAT", name: "1 L bottle, natural", family: "BTL1L", massG: 42, resin: "HDPE" },
  { id: "BTL-1L-WHT", name: "1 L bottle, white", family: "BTL1L", massG: 42, resin: "HDPE" },
];

const R = (productId: string, machineId: string, rate: number, runKw: number, scrap: number): Routing => ({ productId, machineId, rate, runKw, scrap });
export const ROUTINGS: Routing[] = [
  R("CAP-28-WHT", "IM-01", 9000, 68, .035), R("CAP-28-WHT", "IM-02", 9600, 41, .016), R("CAP-28-WHT", "IM-03", 7800, 50, .024),
  R("CAP-28-BLU", "IM-01", 9000, 68, .035), R("CAP-28-BLU", "IM-02", 9600, 41, .016), R("CAP-28-BLU", "IM-03", 7800, 50, .024),
  R("CAP-38-BLK", "IM-01", 6400, 70, .035), R("CAP-38-BLK", "IM-02", 6800, 43, .016), R("CAP-38-BLK", "IM-03", 5600, 52, .025),
  R("CTN-500-NAT", "IM-01", 1500, 72, .03), R("CTN-500-NAT", "IM-02", 1600, 45, .015), R("CTN-500-NAT", "IM-03", 1300, 54, .022),
  R("CTN-1000-WHT", "IM-01", 1000, 74, .032), R("CTN-1000-WHT", "IM-02", 1050, 47, .017),
  R("PAIL-5L-BLU", "IM-01", 280, 78, .038), R("PAIL-5L-BLU", "IM-03", 240, 56, .026),
  R("BTL-1L-NAT", "BM-01", 1100, 86, .028), R("BTL-1L-WHT", "BM-01", 1100, 86, .028),
  ...["CAP-28-WHT", "CAP-28-BLU"].flatMap((p) => [R(p, "PK-01", 45000, 20, 0), R(p, "PK-02", 24750, 11, 0)]),
  R("CAP-38-BLK", "PK-01", 40000, 20, 0), R("CAP-38-BLK", "PK-02", 22000, 11, 0),
  R("CTN-500-NAT", "PK-01", 6000, 20, 0), R("CTN-500-NAT", "PK-02", 3300, 11, 0),
  R("CTN-1000-WHT", "PK-01", 5000, 20, 0), R("CTN-1000-WHT", "PK-02", 2750, 11, 0),
  R("PAIL-5L-BLU", "PK-01", 900, 20, 0), R("PAIL-5L-BLU", "PK-02", 495, 11, 0),
  ...["BTL-1L-NAT", "BTL-1L-WHT"].flatMap((p) => [R(p, "PK-01", 4500, 20, 0), R(p, "PK-02", 2475, 11, 0)]),
];

const O = (id: string, productId: string, customer: string, qty: number, release: number, due: number, priority: "HIGH" | "NORMAL" = "NORMAL"): Order =>
  ({ id, productId, customer: `Customer ${customer}`, qty, release, due, priority });
export const ORDERS: Order[] = [
  O("SO-101", "CAP-28-WHT", "A", 110000, 0, 30, "HIGH"), O("SO-102", "CAP-28-BLU", "B", 90000, 0, 46),
  O("SO-103", "CAP-38-BLK", "A", 60000, 0, 40), O("SO-104", "CTN-500-NAT", "C", 14000, 0, 34, "HIGH"),
  O("SO-105", "CTN-1000-WHT", "C", 9000, 0, 54), O("SO-106", "PAIL-5L-BLU", "D", 2400, 0, 62),
  O("SO-107", "BTL-1L-NAT", "E", 18000, 0, 40), O("SO-108", "BTL-1L-WHT", "E", 16000, 0, 66),
  O("SO-109", "CAP-28-WHT", "B", 80000, 0, 66), O("SO-110", "CTN-500-NAT", "F", 10000, 12, 58),
  O("SO-111", "CAP-38-BLK", "F", 40000, 12, 70), O("SO-112", "CAP-28-BLU", "D", 60000, 24, 70),
  O("SO-113", "CTN-1000-WHT", "A", 6000, 24, 70), O("SO-114", "PAIL-5L-BLU", "G", 1600, 24, 70),
];

export const DOWNTIMES: Downtime[] = [
  { machineId: "BM-01", start: 13, end: 17, kind: "MAINTENANCE", description: "Parison head cleaning (planned)" },
  { machineId: "IM-02", start: 32, end: 38, kind: "MAINTENANCE", description: "Servo drive inspection & clamp lubrication" },
  { machineId: "IM-01", start: 56, end: 60, kind: "MAINTENANCE", description: "Hydraulic oil filter replacement" },
  { machineId: "PK-01", start: 0, end: 6, kind: "UNSTAFFED", description: "Night shift not staffed" },
  { machineId: "PK-02", start: 24, end: 30, kind: "UNSTAFFED", description: "Night shift not staffed" },
];

export const TARIFF: TariffPeriod[] = [
  { band: "OFF_PEAK", start: 0, end: 7, price: 0.068 }, { band: "SHOULDER", start: 7, end: 17, price: 0.098 },
  { band: "PEAK", start: 17, end: 21, price: 0.142 }, { band: "SHOULDER", start: 21, end: 23, price: 0.098 },
  { band: "OFF_PEAK", start: 23, end: 24, price: 0.068 },
];

export const MATERIALS: Material[] = [
  { id: "PP-H", name: "Polypropylene homopolymer resin", kind: "RESIN", stockKg: 1600, costPerKg: 1.15 },
  { id: "HDPE", name: "High-density polyethylene resin", kind: "RESIN", stockKg: 1100, costPerKg: 1.05 },
  { id: "MB-WHT", name: "White masterbatch", kind: "MASTERBATCH", stockKg: 60, costPerKg: 3.4 },
  { id: "MB-BLU", name: "Blue masterbatch", kind: "MASTERBATCH", stockKg: 40, costPerKg: 3.9 },
  { id: "MB-BLK", name: "Black masterbatch", kind: "MASTERBATCH", stockKg: 30, costPerKg: 3.1 },
];

export const AGENTS = [
  { name: "Factory Intelligence", role: "Loads the digital model of machines, routings and orders" },
  { name: "Data Quality", role: "Checks completeness and consistency of the input data" },
  { name: "Energy Intelligence", role: "Profiles tariff bands and machine power curves" },
  { name: "Production Planning", role: "Builds the reference (baseline) schedule" },
  { name: "Optimization", role: "Searches schedules against the weighted objective" },
  { name: "Independent Validation", role: "Re-checks every hard constraint of the plan" },
  { name: "Decision Explanation", role: "Explains what changed and why" },
  { name: "Human Approval Controller", role: "Routes the plan to a human reviewer" },
];

export const bandAt = (hour: number): TariffPeriod => {
  const h = ((hour % 24) + 24) % 24;
  return TARIFF.find((t) => h >= t.start && h < t.end) ?? TARIFF[0];
};
export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
export const machineById = (id: string) => MACHINES.find((m) => m.id === id);
