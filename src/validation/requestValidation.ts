import {
  NormalizeSymptomsContextSchema,
  createAnswerCycleQuestionContextSchema,
  createCycleSummaryContextSchema,
  createDailyInsightsV2ContextSchema,
  createDailyWellnessContextSchema,
  createExplainInsightContextSchema,
} from "../ai/schemas";
import type { SymptomCatalogVersion } from "../ai/symptomCatalog";
import type { AITaskName } from "../ai/systemInstructions";
import type { AIRequest } from "../models/AIRequest";

export const MAX_REQUEST_BYTES = 32 * 1_024;

export const SUPPORTED_TASKS: readonly AITaskName[] = [
  "normalize_symptoms",
  "explain_insight",
  "daily_wellness_recommendation",
  "daily_insights_v2",
  "cycle_summary",
  "answer_cycle_question",
];

type ValidationResult =
  | { success: true; data: AIRequest }
  | {
      success: false;
      code: "INVALID_REQUEST" | "UNSUPPORTED_TASK";
      message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSupportedTask(value: unknown): value is AITaskName {
  return typeof value === "string" && SUPPORTED_TASKS.includes(value as AITaskName);
}

function invalidContext(task: AITaskName, issuePath: PropertyKey[]): ValidationResult {
  const field = issuePath.length > 0 ? `context.${issuePath.join(".")}` : "context";
  return {
    success: false,
    code: "INVALID_REQUEST",
    message: `${field} is invalid for task ${task}`,
  };
}

export function validateAIRequest(
  body: unknown,
  catalogVersion: SymptomCatalogVersion = 1,
): ValidationResult {
  if (!isRecord(body)) {
    return { success: false, code: "INVALID_REQUEST", message: "task is required" };
  }

  try {
    if (Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_REQUEST_BYTES) {
      return { success: false, code: "INVALID_REQUEST", message: "request body is too large" };
    }
  } catch {
    return { success: false, code: "INVALID_REQUEST", message: "request body is invalid" };
  }

  if (!("task" in body)) {
    return { success: false, code: "INVALID_REQUEST", message: "task is required" };
  }

  if (!isSupportedTask(body.task)) {
    return { success: false, code: "UNSUPPORTED_TASK", message: "task is not supported" };
  }

  if (!isRecord(body.context)) {
    return { success: false, code: "INVALID_REQUEST", message: "context is required" };
  }

  switch (body.task) {
    case "normalize_symptoms": {
      const result = NormalizeSymptomsContextSchema.safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
    case "explain_insight": {
      const result = createExplainInsightContextSchema(catalogVersion).safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
    case "daily_wellness_recommendation": {
      const result = createDailyWellnessContextSchema(catalogVersion).safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
    case "daily_insights_v2": {
      if (catalogVersion < 2) {
        return {
          success: false,
          code: "INVALID_REQUEST",
          message: "daily_insights_v2 requires X-Cecy-Symptom-Catalog-Version 2",
        };
      }
      if (Object.keys(body).some((key) => key !== "task" && key !== "context")) {
        return {
          success: false,
          code: "INVALID_REQUEST",
          message: "request contains unsupported fields",
        };
      }
      const result = createDailyInsightsV2ContextSchema(catalogVersion).safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
    case "cycle_summary": {
      const result = createCycleSummaryContextSchema(catalogVersion).safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
    case "answer_cycle_question": {
      const result = createAnswerCycleQuestionContextSchema(catalogVersion).safeParse(body.context);
      return result.success
        ? {
            success: true,
            data: { task: body.task, context: result.data, catalogVersion },
          }
        : invalidContext(body.task, result.error.issues[0]?.path ?? []);
    }
  }
}
