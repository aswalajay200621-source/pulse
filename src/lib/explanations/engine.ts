import {
  EXPLANATION_RULES,
  type ExplanationCategory,
  type ExplanationRule,
  type ExplanationSeverity,
} from "./rules";

export interface FindingInput {
  ruleId?: string | null;
  category?: string | null;
  source?: string | null;
  severity?: string | null;
  title?: string | null;
  description?: string | null;
  remediation?: string | null;
  affectedResource?: string | null;
  filePath?: string | null;
  packageName?: string | null;
  fixedVersion?: string | null;
  timestamp?: string | null;
}

export interface ExplainedFinding {
  ruleId: string;
  category: ExplanationCategory | "general";  title: string;
  /** The title in everyday words; the scanner's own title when Pulse has no matching explanation. */
  plainTitle: string;
  /** Preserves scanner-provided severity when available; never exaggerates. */
  severity: ExplanationSeverity;
  whatHappened: string;
  whyItMatters: string;
  whatCouldHappen: string;  howToFix: string;
  /** The exact technical fix, for a developer. */
  developerFix: string;
  technicalDetails: string;
  detectionSource: string;
  affectedTarget: string | null;
  timestamp: string | null;
  documentationUrl: string | null;
  isFallback: boolean;
}

const VALID_SEVERITIES = new Set<ExplanationSeverity>([
  "critical",
  "high",
  "medium",
  "low",
  "informational",
]);

function normalizeSeverity(
  scannerSeverity?: string | null,
  ruleSeverity?: ExplanationSeverity
): ExplanationSeverity {
  if (scannerSeverity) {
    const lower = scannerSeverity.toLowerCase() as ExplanationSeverity;
    if (VALID_SEVERITIES.has(lower)) return lower;
  }
  return ruleSeverity ?? "informational";
}

function findMatchingRule(input: FindingInput): ExplanationRule | null {
  // 1. Exact ruleId match
  if (input.ruleId) {
    const byId = EXPLANATION_RULES.find((r) => r.ruleId === input.ruleId);
    if (byId) return byId;
  }

  // 2. Heuristic match for dependency findings
  if (input.source === "dependency_scan" || input.category === "vulnerable_dependency") {
    return (
      EXPLANATION_RULES.find((r) =>
        input.fixedVersion ? r.ruleId === "dep-vuln-with-fix" : r.ruleId === "dep-vuln-no-fix"
      ) ?? null
    );
  }

  // 2.5. Heuristic match for security headers by title / affectedResource
  const text = `${input.ruleId || ""} ${input.title || ""} ${input.affectedResource || ""}`.toLowerCase();
  if (text.includes("content-security-policy") || text.includes("csp")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "missing-csp") ?? null;
  }
  if (text.includes("x-frame-options") || text.includes("clickjacking")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "missing-x-frame-options") ?? null;
  }
  if (text.includes("x-content-type-options") || text.includes("nosniff") || text.includes("mime")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "missing-x-content-type-options") ?? null;
  }
  if (text.includes("referrer-policy") || text.includes("referrer")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "missing-referrer-policy") ?? null;
  }
  if (text.includes("server banner") || text.includes("server software banner") ||text.includes("server header") || text.includes("server-banner")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "server-banner-exposed") ?? null;
  }
  if (text.includes("x-powered-by")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "x-powered-by-exposed") ?? null;
  }
  if (text.includes("strict-transport-security") || text.includes("hsts")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "missing-hsts") ?? null;
  }
  if (text.includes("insecure http") || text.includes("no https")) {
    return EXPLANATION_RULES.find((r) => r.ruleId === "insecure-http") ?? null;
  }

  // 3. Heuristic match by category
  if (input.category) {
    const byCat = EXPLANATION_RULES.find((r) => r.category === input.category);
    if (byCat) return byCat;
  }

  return null;
}

/**
 * Deterministic, rule-based explanation engine.
 * Translates technical monitoring/security findings into beginner-friendly
 * explanations while preserving original scanner severity and technical details.
 */
export function explainFinding(input: FindingInput): ExplainedFinding {
  const rule = findMatchingRule(input);
  // Matched on category alone: the rule's title could name a different problem
  const guessed = !!rule && rule.ruleId !== input.ruleId && !findMatchingRule({ ...input, category: null }) && input.category !== "vulnerable_dependency";
  const isPackage = !!rule && rule.category === "vulnerable_dependency" && !!input.packageName;
  const affectedTarget =
    input.affectedResource ||
    input.filePath ||
    (input.packageName ? `${input.packageName}` : null);

  if (rule) {
    return {
      ruleId: rule.ruleId,
      category: rule.category,
      title: input.title || rule.title,
      plainTitle: isPackage
        ? `${input.packageName} has a known security problem`
        : (guessed && input.title) || rule.title,
      severity: normalizeSeverity(input.severity, rule.severity),
      whatHappened: rule.plainExplanation,
      whyItMatters: rule.whyItMatters,
      whatCouldHappen: rule.possibleConsequences,
      howToFix:
        isPackage && input.fixedVersion
          ? `Update ${input.packageName} to version ${input.fixedVersion} or newer, then release your app again.`
          : rule.plainFix,
      developerFix: input.remediation || rule.recommendedFix,
      technicalDetails: input.description || rule.technicalDescription,
      detectionSource: input.source || rule.detectionSource,
      affectedTarget,
      timestamp: input.timestamp ?? null,
      documentationUrl: rule.documentationUrl ?? null,
      isFallback: false,
    };
  }

  // Safe fallback for unsupported/unknown findings
  return {
    ruleId: input.ruleId || "pulse-generic-finding",
    category: "general",
    title: input.title || "Something to check",
    plainTitle: input.title || "Something to check",
    severity: normalizeSeverity(input.severity, "informational"),
    whatHappened:
      "Pulse found something worth checking, but has no simple explanation for it yet.",
    whyItMatters:
      "Small problems are easier to fix before they grow.",
    whatCouldHappen:
      "It depends on how your app is built.",
    howToFix: "Show the technical details below to your developer.",
    developerFix: input.remediation || "See the technical details.",
    technicalDetails:
      input.description || "No more details.",
    detectionSource: input.source || "Pulse Scanner",
    affectedTarget,
    timestamp: input.timestamp ?? null,
    documentationUrl: null,
    isFallback: true,
  };
}
