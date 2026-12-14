import assert from "node:assert/strict";
import test from "node:test";
import type { HttpRequest, InvocationContext } from "@azure/functions";
import { createNormalizedSymptomsSchema } from "../src/ai/schemas";
import {
  COMPREHENSIVE_SYMPTOM_CODES,
  EXPANDED_SYMPTOM_CODES,
  LEGACY_SYMPTOM_CODES,
  SYMPTOM_CATALOG_HEADER,
  parseSymptomCatalogVersion,
} from "../src/ai/symptomCatalog";
import { taskInstructionsFor } from "../src/ai/systemInstructions";
import { ai, processAIRequest } from "../src/functions/ai";
import { validateAIRequest } from "../src/validation/requestValidation";

const additions = EXPANDED_SYMPTOM_CODES.filter(
  (code) => !(LEGACY_SYMPTOM_CODES as readonly string[]).includes(code),
);

const v3Additions = COMPREHENSIVE_SYMPTOM_CODES.filter(
  (code) => !(EXPANDED_SYMPTOM_CODES as readonly string[]).includes(code),
);

test("defines 13 legacy codes, 39 v2 codes, and 79 unique v3 codes", () => {
  assert.equal(LEGACY_SYMPTOM_CODES.length, 13);
  assert.equal(EXPANDED_SYMPTOM_CODES.length, 39);
  assert.equal(new Set(EXPANDED_SYMPTOM_CODES).size, 39);
  assert.deepEqual(EXPANDED_SYMPTOM_CODES.slice(0, 13), LEGACY_SYMPTOM_CODES);
  assert.equal(COMPREHENSIVE_SYMPTOM_CODES.length, 79);
  assert.equal(new Set(COMPREHENSIVE_SYMPTOM_CODES).size, 79);
  assert.deepEqual(COMPREHENSIVE_SYMPTOM_CODES.slice(0, 39), EXPANDED_SYMPTOM_CODES);
  assert.equal(v3Additions.length, 40);
});

test("defaults missing catalog negotiation to v1 and accepts explicit versions", () => {
  assert.deepEqual(parseSymptomCatalogVersion(undefined), { success: true, version: 1 });
  assert.deepEqual(parseSymptomCatalogVersion(null), { success: true, version: 1 });
  assert.deepEqual(parseSymptomCatalogVersion("1"), { success: true, version: 1 });
  assert.deepEqual(parseSymptomCatalogVersion("2"), { success: true, version: 2 });
  assert.deepEqual(parseSymptomCatalogVersion("3"), { success: true, version: 3 });
  assert.equal(parseSymptomCatalogVersion(" 2 ").success, false);
  assert.equal(parseSymptomCatalogVersion("4").success, false);
});

test("rejects an unsupported catalog header before parsing the body", async () => {
  let parsedBody = false;
  const request = {
    headers: new Headers([[SYMPTOM_CATALOG_HEADER, "4"]]),
    arrayBuffer: async () => {
      parsedBody = true;
      return new ArrayBuffer(0);
    },
  } as unknown as HttpRequest;
  const context = { log: () => undefined } as unknown as InvocationContext;

  const response = await ai(request, context);

  assert.equal(response.status, 400);
  assert.equal(parsedBody, false);
  assert.deepEqual(response.jsonBody, {
    success: false,
    error: {
      code: "INVALID_REQUEST",
      message: `${SYMPTOM_CATALOG_HEADER} must be 1, 2, or 3`,
    },
  });
});

test("v3 accepts all 79 symptom codes while v2 rejects v3-only codes", () => {
  for (const code of v3Additions) {
    assert.equal(
      createNormalizedSymptomsSchema(3).safeParse({
        symptoms: [{ type: code, severity: "mild" }],
      }).success,
      true,
      `v3 should accept ${code}`,
    );
    assert.equal(
      createNormalizedSymptomsSchema(2).safeParse({
        symptoms: [{ type: code, severity: "mild" }],
      }).success,
      false,
      `v2 should reject ${code}`,
    );
  }
  assert.equal(
    validateAIRequest(
      {
        task: "daily_insights_v2",
        context: {
          schemaVersion: 2,
          cycleDay: 14,
          phase: { value: "ovulation", basis: "estimated", limitations: ["phase_boundary_uncertain"] },
          symptoms: [
            { type: "ovulation_pain", severity: "mild" },
            { type: "migraine", severity: "moderate" },
          ],
          dailyBleeding: null,
          preferences: {
            activityLevel: "moderately_active",
            preferredExercises: ["walking"],
            dietaryPreference: "none",
            foodAllergies: [],
            userGoals: ["manage_symptoms"],
          },
          requestedSections: ["self_care", "food"],
        },
      },
      3,
    ).success,
    true,
  );
});

test("passes an explicit v2 HTTP header through to the task handler", async () => {
  const request = {
    headers: new Headers([[SYMPTOM_CATALOG_HEADER, "2"]]),
    arrayBuffer: async () =>
      new TextEncoder().encode(
        JSON.stringify({
          task: "normalize_symptoms",
          context: { text: "I feel dizzy" },
        }),
      ).buffer,
  } as unknown as HttpRequest;
  const context = { log: () => undefined } as unknown as InvocationContext;
  let receivedVersion: number | undefined;

  const response = await ai(request, context, {
    normalizeSymptoms: async (_requestContext, version) => {
      receivedVersion = version;
      return { symptoms: [{ type: "dizziness", severity: null }] };
    },
  });

  assert.equal(receivedVersion, 2);
  assert.equal(response.status, 200);
});

test("v1 never returns v2-only normalized symptom codes", async () => {
  const response = await processAIRequest(
    { task: "normalize_symptoms", context: { text: "I feel dizzy" } },
    {
      normalizeSymptoms: async () => ({
        symptoms: [{ type: "dizziness", severity: null }],
      }),
    },
  );

  assert.equal(response.status, 502);
  assert.equal((response.jsonBody as { error: { code: string } }).error.code, "AI_RESPONSE_INVALID");
});

test("v2 accepts every added normalized symptom code", async () => {
  const response = await processAIRequest(
    { task: "normalize_symptoms", context: { text: "Synthetic catalog fixture" } },
    {
      normalizeSymptoms: async (_context, version) => {
        assert.equal(version, 2);
        return { symptoms: additions.map((type) => ({ type, severity: null })) };
      },
    },
    2,
  );

  assert.equal(response.status, 200);
  assert.equal((response.jsonBody as { data: { symptoms: unknown[] } }).data.symptoms.length, 26);
});

test("normalization permits 39 unique v2 types and rejects duplicates", () => {
  const schema = createNormalizedSymptomsSchema(2);
  assert.equal(
    schema.safeParse({
      symptoms: EXPANDED_SYMPTOM_CODES.map((type) => ({ type, severity: null })),
    }).success,
    true,
  );
  assert.equal(
    schema.safeParse({
      symptoms: [
        { type: "cramps", severity: null },
        { type: "cramps", severity: "mild" },
      ],
    }).success,
    false,
  );
});

test("normalization requires null severity for rating observations", () => {
  const schema = createNormalizedSymptomsSchema(2);
  for (const type of ["sleep_change", "low_energy", "libido"] as const) {
    assert.equal(schema.safeParse({ symptoms: [{ type, severity: null }] }).success, true);
    assert.equal(schema.safeParse({ symptoms: [{ type, severity: "severe" }] }).success, false);
  }
});

test("normalization instructions classify explicit sex-drive ratings for user review", () => {
  const instructions = taskInstructionsFor("normalize_symptoms", 2);
  assert.match(instructions, /low, typical, high, changed/);
  assert.match(instructions, /return libido with null severity/);
  assert.match(instructions, /low-only restriction applies to wellness request contexts/);
});

test("v2 accepts all 39 codes in wellness and cycle summaries", () => {
  const wellness = validateAIRequest(
    {
      task: "daily_wellness_recommendation",
      context: {
        symptoms: EXPANDED_SYMPTOM_CODES.map((type) => ({ type, severity: null })),
        activityLevel: "moderately_active",
        preferredExercises: [],
        dietaryPreference: "none",
        foodAllergies: [],
        userGoals: [],
      },
    },
    2,
  );
  const summary = validateAIRequest(
    {
      task: "cycle_summary",
      context: {
        periodLabel: "Synthetic cycle",
        cycleLength: 30,
        averageCycleLength: 29,
        periodLength: 5,
        commonSymptoms: EXPANDED_SYMPTOM_CODES,
        observations: [],
      },
    },
    2,
  );

  assert.equal(wellness.success, true);
  assert.equal(summary.success, true);
});

test("v2 accepts all codes in insight and single or multi-symptom question facts", () => {
  for (const symptom of EXPANDED_SYMPTOM_CODES) {
    assert.equal(
      validateAIRequest(
        {
          task: "explain_insight",
          context: { insightType: "symptom_timing", facts: { symptom, count: 2 } },
        },
        2,
      ).success,
      true,
    );
    assert.equal(
      validateAIRequest(
        {
          task: "answer_cycle_question",
          context: { question: "What do the supplied records show?", facts: { symptom } },
        },
        2,
      ).success,
      true,
    );
  }

  assert.equal(
    validateAIRequest(
      {
        task: "answer_cycle_question",
        context: {
          question: "Which supplied symptoms were common?",
          facts: {
            symptoms: EXPANDED_SYMPTOM_CODES.map((symptom) => ({ symptom, count: 1 })),
          },
        },
      },
      2,
    ).success,
    true,
  );
});

test("v1 rejects v2-only codes in every symptom-bearing request shape", () => {
  const contexts = [
    {
      task: "explain_insight",
      context: { insightType: "symptom_timing", facts: { symptom: "dizziness" } },
    },
    {
      task: "daily_wellness_recommendation",
      context: {
        symptoms: [{ type: "dizziness", severity: null }],
        activityLevel: "moderately_active",
        preferredExercises: [],
        dietaryPreference: "none",
        foodAllergies: [],
        userGoals: [],
      },
    },
    {
      task: "cycle_summary",
      context: {
        periodLabel: "Synthetic cycle",
        cycleLength: 30,
        averageCycleLength: 29,
        periodLength: 5,
        commonSymptoms: ["dizziness"],
        observations: [],
      },
    },
    {
      task: "answer_cycle_question",
      context: { question: "What was supplied?", facts: { symptom: "dizziness" } },
    },
    {
      task: "answer_cycle_question",
      context: {
        question: "What was supplied?",
        facts: { symptoms: [{ symptom: "dizziness", count: 1 }] },
      },
    },
  ];

  contexts.forEach((request) => assert.equal(validateAIRequest(request).success, false));
});

test("normalization text limits use Unicode code points", () => {
  assert.equal(
    validateAIRequest({
      task: "normalize_symptoms",
      context: { text: "🙂".repeat(2_000) },
    }).success,
    true,
  );
  assert.equal(
    validateAIRequest({
      task: "normalize_symptoms",
      context: { text: "🙂".repeat(2_001) },
    }).success,
    false,
  );
  assert.equal(
    validateAIRequest({
      task: "normalize_symptoms",
      context: { text: "e\u0301".repeat(1_000) },
    }).success,
    true,
  );
  assert.equal(
    validateAIRequest({
      task: "normalize_symptoms",
      context: { text: "e\u0301".repeat(1_001) },
    }).success,
    false,
  );
});
