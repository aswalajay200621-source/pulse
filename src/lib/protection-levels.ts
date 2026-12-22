export type ProtectionStatus = "connected" | "not_connected" | "needs_attention";

export interface ProtectionLevelInfo {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  optional: boolean;
  status: ProtectionStatus;
  statusReason?: string;
  detects: string;
  safeLabel: string;
  safeBecause: string;
  youGive: string;
  cantSee: string;
  ctaLabel: string;
  ctaTab?: string;
}

export interface ProtectionInput {
  hasUrl: boolean;
  appStatus?: string | null;
  domainVerifiedAt?: string | null;
  healthCheckEnabled?: boolean;
  healthCheckPath?: string | null;
  lastHealthCheckOk?: boolean | null;
  lastHealthCheckAt?: string | null;
  hasActiveIngestKey?: boolean;
  lastErrorEventAt?: string | null;
  hasGithubRepo?: boolean;
  githubLastBuildFailed?: boolean;
  hasActiveFlowCheck?: boolean;
  flowCheckFailing?: boolean;
  now?: Date;
}

export function computeProtectionLevels(input: ProtectionInput): {
  levels: ProtectionLevelInfo[];
  connectedCount: number;
} {
  const now = input.now ?? new Date();
  const thirtyDaysAgoMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  // Level 1: App URL (required, always on)
  const level1Status: ProtectionStatus = input.hasUrl ? "connected" : "not_connected";

  // Level 2: Domain verification
  const level2Status: ProtectionStatus = input.domainVerifiedAt
    ? "connected"
    : "not_connected";

  // Level 3: Health check route
  let level3Status: ProtectionStatus = "not_connected";
  let level3Reason: string | undefined;
  if (input.healthCheckEnabled && input.healthCheckPath) {
    if (input.lastHealthCheckOk === false) {
      level3Status = "needs_attention";
      level3Reason = "Your backend or database isn't answering.";
    } else {
      level3Status = "connected";
    }
  }

  // Level 4: Error reporting snippet
  let level4Status: ProtectionStatus = "not_connected";
  let level4Reason: string | undefined;
  if (input.hasActiveIngestKey) {
    if (!input.lastErrorEventAt) {
      level4Status = "needs_attention";
      level4Reason = "You made a key, but no error report has arrived yet.";
    } else if (new Date(input.lastErrorEventAt).getTime() < thirtyDaysAgoMs) {
      level4Status = "needs_attention";
      level4Reason = "No error reports received in the last 30 days.";
    } else {
      level4Status = "connected";
    }
  }

  // Level 5: GitHub (read-only)
  let level5Status: ProtectionStatus = "not_connected";
  let level5Reason: string | undefined;
  if (input.hasGithubRepo) {
    if (input.githubLastBuildFailed) {
      level5Status = "needs_attention";
      level5Reason = "Your latest code change couldn't be built.";
    } else {
      level5Status = "connected";
    }
  }

  // Level 6: Test account (login flow check)
  let level6Status: ProtectionStatus = "not_connected";
  let level6Reason: string | undefined;
  if (input.hasActiveFlowCheck) {
    if (input.flowCheckFailing) {
      level6Status = "needs_attention";
      level6Reason = "The test login isn't working.";
    } else {
      level6Status = "connected";
    }
  }

  const levels: ProtectionLevelInfo[] = [
    {
      level: 1,
      title: "Your app's web address",
      optional: false,
      status: level1Status,
      detects:
        "your site being down or slow, error pages, and a security certificate or web address about to expire.",
      safeLabel: "Is it safe?",
      safeBecause:
        "Pulse only visits the same public address anyone can open in a browser.",
      youGive: "your app's public web address.",
      cantSee:
        "anything behind the page, such as your database, login or file uploads.",
      ctaLabel: "View monitoring",
      ctaTab: "monitoring",
    },
    {
      level: 2,
      title: "Prove you own the domain",
      optional: true,
      status: level2Status,
      detects:
        "security mistakes on your live app, such as private files anyone can open, missing protections, or a database that is open to the public.",
      safeLabel: "Is it safe?",
      safeBecause:
        "you add a small file or a setting to your domain to show the site is yours. Pulse never gets a password. Without this step, Pulse doesn't run the deeper checks.",
      youGive: "a small file on your site, or one setting on your domain.",
      cantSee: "problems inside your code.",
      ctaLabel: level2Status === "connected" ? "Manage" : "Prove it's yours",
      ctaTab: "deep-scan",
    },
    {
      level: 3,
      title: "Let Pulse check your backend and database",
      optional: true,
      status: level3Status,
      statusReason: level3Reason,
      detects:
        "a paused or broken database, missing settings, or another service your app needs being down, even when your homepage still loads.",
      safeLabel: "Is it safe?",
      safeBecause:
        'you or your developer add a small page that only answers "ok" or "error". It never shows private details.',
      youGive: "the address of that page, such as /api/health.",
      cantSee: "bugs in features that this page doesn't test.",
      ctaLabel:
        level3Status === "not_connected" ? "Set up" : "Manage",
      ctaTab: "health-check",
    },
    {
      level: 4,
      title: "Turn on error reporting",
      optional: true,
      status: level4Status,
      statusReason: level4Reason,
      detects:
        "real errors that your users run into, with an alert when a new one appears.",
      safeLabel: "Is it safe?",
      safeBecause:
        "the key can only SEND error reports and cannot read anything. Emails, passwords and keys are removed before saving, and reports are deleted after 30 days. You can turn the key off at any time.",
      youGive: "a few lines of code in your app and a send-only key.",
      cantSee: "errors that your app never reports.",
      ctaLabel:
        level4Status === "not_connected" ? "Set up" : "Manage",
      ctaTab: "errors",
    },
    {
      level: 5,
      title: "Connect your code on GitHub (view only)",
      optional: true,
      status: level5Status,
      statusReason: level5Reason,
      detects:
        "passwords left in your code by accident, building blocks with known security problems, updates that didn't go live, and missing automatic tests.",
      safeLabel: "Is it safe?",
      safeBecause:
        "Pulse can only look, you choose which projects, Pulse never changes your code, and you can disconnect at any time.",
      youGive: "permission to view the projects you choose.",
      cantSee: "how your app behaves while running.",
      ctaLabel:
        level5Status === "not_connected" ? "Connect GitHub" : "Manage GitHub",
      ctaTab: "code",
    },
    {
      level: 6,
      title: "Add a test account (optional, advanced)",
      optional: true,
      status: level6Status,
      statusReason: level6Reason,
      detects: "a broken login, so you hear about it before your users do.",
      safeLabel: "Safe only if:",
      safeBecause:
        "you use a throwaway test account that has no real data and no admin rights. The password is encrypted, never shown again, used only for this check, and you can delete it at any time. Never use your own account or an admin account.",
      youGive: "a login address and a test account's email and password.",
      cantSee: "anything beyond the single login step that you set up.",
      ctaLabel:
        level6Status === "not_connected" ? "Set up login check" : "Manage login check",
    },
  ];

  const connectedCount = levels.filter((l) => l.status !== "not_connected").length;
  return { levels, connectedCount };
}
