/**
 * MediCostBD — Seed Loading & Hospital Pricing Profiles
 * ======================================================
 * Seed DATA lives outside the source code in /seed/seed-data.json and
 * /seed/hospital-profiles.json (loaded at runtime, only used to populate an
 * empty database on first run). This module only contains the logic that
 * turns that data into seeded hospital records.
 */

import { readFileSync } from "node:fs";
import type { DB, Hospital, HospitalServiceRate } from "../types.js";

function loadSeedJson<T>(filename: string): T | null {
  try {
    const raw = readFileSync(new URL(`../../seed/${filename}`, import.meta.url), "utf8");
    return JSON.parse(raw) as T;
  } catch (err) {
    console.warn(`[seed] Could not load seed/${filename}; skipping seed data.`, err);
    return null;
  }
}

const seedJson = loadSeedJson<DB>("seed-data.json");

/** Empty-shaped fallback so the app keeps working (unseeded) if the JSON is missing. */
export const seedData: DB = seedJson ?? {
  knowledgeBase: {},
  doctors: [],
  costs: [],
  hospitals: [],
  medicines: [],
  deliveryZones: [],
};

// ── Hospital-Specific Pricing Profiles ────────────────────────────────────

interface HospitalPricingProfile {
  ward: number; cabin: number; deluxeCabin: number;
  icu: number; nicu: number; ccu: number; hdu: number;
  cbc: number; dengue: number; lipid: number; creatinine: number;
  ecg: number; echo: number; usgAbdomen: number; xray: number;
  cSection: number; appendectomy: number; gallbladder: number;
  emergencyObs: number; oxygenPerHour: number;
}

type HospitalProfileMap = Record<string, HospitalPricingProfile> & {
  defaultGov?: HospitalPricingProfile;
};

interface ServiceTemplate {
  key: keyof HospitalPricingProfile;
  idSuffix: string;
  name: string;
  category: string;
  unit: string;
}

const profileJson = loadSeedJson<HospitalProfileMap>("hospital-profiles.json") ?? {};
const serviceTemplates = loadSeedJson<ServiceTemplate[]>("service-templates.json") ?? [];
const DEFAULT_GOV_PROFILE: HospitalPricingProfile | undefined = profileJson.defaultGov;

function profileFor(h: Hospital): HospitalPricingProfile | null {
  const specific = profileJson[String(h.id)];
  if (specific) return specific;
  if (!DEFAULT_GOV_PROFILE) {
    console.warn("[seed] hospital-profiles.json has no defaultGov entry; hospital", h.id, "gets no pricing profile.");
    return null;
  }
  // Gov hospitals without a specific profile use the default gov profile,
  // with the hospital's own cabin price (when set) taking precedence.
  return { ...DEFAULT_GOV_PROFILE, cabin: h.cabin ?? DEFAULT_GOV_PROFILE.cabin };
}

function buildServicesFromProfile(hospId: number, p: HospitalPricingProfile): HospitalServiceRate[] {
  return serviceTemplates.map((t) => ({
    id: `h${hospId}-${t.idSuffix}`,
    name: t.name,
    category: t.category,
    unit: t.unit,
    price: p[t.key],
  }));
}

export function buildSeededHospitals(): Hospital[] {
  return seedData.hospitals.map((h) => {
    const profile = profileFor(h);
    const docs = seedData.doctors.filter((d) => d.hospId === h.id);
    const depts = Array.from(new Set(docs.map((d) => d.dept)));
    return {
      ...h,
      ward: h.ward ?? profile?.ward,
      cabin: h.cabin ?? profile?.cabin,
      icu: h.icu ?? profile?.icu,
      nicu: h.nicu ?? profile?.nicu,
      ccu: h.ccu ?? profile?.ccu,
      departments: h.departments ?? depts,
      services:
        h.services && h.services.length > 0
          ? h.services
          : profile
            ? buildServicesFromProfile(h.id, profile)
            : [],
    };
  });
}
