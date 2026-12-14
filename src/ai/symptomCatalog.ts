export const SYMPTOM_CATALOG_HEADER = "X-Cecy-Symptom-Catalog-Version";

export const LEGACY_SYMPTOM_CODES = [
  "cramps",
  "headache",
  "bloating",
  "fatigue",
  "mood_change",
  "acne",
  "back_pain",
  "breast_tenderness",
  "nausea",
  "cravings",
  "sleep_change",
  "low_energy",
  "digestive_change",
] as const;

export const EXPANDED_SYMPTOM_CODES = [
  ...LEGACY_SYMPTOM_CODES,
  "pelvic_pain",
  "joint_pain",
  "muscle_aches",
  "breast_swelling",
  "anxiety",
  "irritability",
  "low_mood",
  "mood_swings",
  "difficulty_concentrating",
  "brain_fog",
  "insomnia",
  "dizziness",
  "constipation",
  "diarrhea",
  "appetite_changes",
  "vomiting",
  "oily_skin",
  "dry_skin",
  "hair_changes",
  "hot_flashes",
  "night_sweats",
  "discharge_changes",
  "vaginal_dryness",
  "vaginal_itching",
  "urinary_discomfort",
  "libido",
] as const;

export const COMPREHENSIVE_SYMPTOM_CODES = [
  ...EXPANDED_SYMPTOM_CODES,
  // Pain and discomfort
  "migraine",
  "ovulation_pain",
  "pain_during_sex",
  "leg_pain",
  "neck_shoulder_tension",
  "abdominal_pain",
  "vulvar_pain",
  "body_aches",
  // Mood and focus
  "crying_spells",
  "overwhelmed",
  "low_motivation",
  "stress",
  "sensitivity",
  "calm",
  "happy",
  "energetic_mood",
  // Energy and sleep
  "oversleeping",
  "vivid_dreams",
  "restless_sleep",
  "waking_early",
  "afternoon_crash",
  // Digestion and appetite
  "gas",
  "heartburn",
  "sweet_cravings",
  "salty_cravings",
  "increased_appetite",
  "decreased_appetite",
  "increased_thirst",
  // Skin and hair
  "hair_shedding",
  "oily_hair",
  "skin_rash",
  "skin_sensitivity",
  // Other body changes
  "water_retention",
  "heart_palpitations",
  "chills",
  "fever",
  "congestion",
  "frequent_urination",
  "unusual_discharge_odor",
  "weight_fluctuation",
] as const;

export type SymptomCatalogVersion = 1 | 2 | 3;
export type LegacySymptomCode = (typeof LEGACY_SYMPTOM_CODES)[number];
export type ExpandedSymptomCode = (typeof EXPANDED_SYMPTOM_CODES)[number];
export type ComprehensiveSymptomCode = (typeof COMPREHENSIVE_SYMPTOM_CODES)[number];

export type CatalogVersionResult =
  | { success: true; version: SymptomCatalogVersion }
  | { success: false; message: string };

export function parseSymptomCatalogVersion(value: string | null | undefined): CatalogVersionResult {
  if (value === null || value === undefined) {
    return { success: true, version: 1 };
  }
  if (value === "1" || value === "2" || value === "3") {
    return { success: true, version: Number(value) as SymptomCatalogVersion };
  }
  return {
    success: false,
    message: `${SYMPTOM_CATALOG_HEADER} must be 1, 2, or 3`,
  };
}

export function symptomCodesForVersion(
  version: SymptomCatalogVersion,
):
  | typeof LEGACY_SYMPTOM_CODES
  | typeof EXPANDED_SYMPTOM_CODES
  | typeof COMPREHENSIVE_SYMPTOM_CODES {
  if (version === 1) return LEGACY_SYMPTOM_CODES;
  if (version === 2) return EXPANDED_SYMPTOM_CODES;
  return COMPREHENSIVE_SYMPTOM_CODES;
}

export function maxSymptomsForVersion(version: SymptomCatalogVersion): number {
  return version === 1 ? 20 : symptomCodesForVersion(version).length;
}

export function isSymptomCode(
  value: unknown,
  version: SymptomCatalogVersion,
): value is ComprehensiveSymptomCode {
  return (
    typeof value === "string" &&
    (symptomCodesForVersion(version) as readonly string[]).includes(value)
  );
}
