/**
 * OSV (Open Source Vulnerabilities) Dependency Scanner
 *
 * Fetches vulnerability data from the OSV API for parsed package dependencies.
 * Never invents severity or fixed versions — marks missing fields as null.
 * https://osv.dev/docs/
 */

export type Ecosystem =
  | "npm"
  | "PyPI"
  | "Go"
  | "crates.io"
  | "RubyGems"
  | "Maven"
  | "NuGet";

export interface ParsedPackage {
  name: string;
  version: string;
  ecosystem: Ecosystem;
  manifestFile: string;
}

export interface OsvVulnerability {
  id: string;
  summary: string | null;
  severity: "critical" | "high" | "medium" | "low" | null;
  affectedVersionRange: string | null;
  fixedVersion: string | null;
  reference: string | null;
}

export interface DependencyFinding {
  packageName: string;
  installedVersion: string;
  ecosystem: Ecosystem;
  manifestFile: string;
  vulnerability: OsvVulnerability;
  findingKey: string;
}

/** Parse package.json for direct dependencies */
function parsePackageJson(content: string): ParsedPackage[] {
  try {
    const pkg = JSON.parse(content);
    const deps: ParsedPackage[] = [];
    for (const [name, version] of Object.entries({
      ...pkg.dependencies,
      ...pkg.devDependencies,
    })) {
      const v = String(version).replace(/^[\^~>=<]/, "").split(" ")[0];
      if (v && v !== "*") {
        deps.push({ name, version: v, ecosystem: "npm", manifestFile: "package.json" });
      }
    }
    return deps;
  } catch {
    return [];
  }
}

/** Parse requirements.txt (simple name==version lines) */
function parseRequirementsTxt(content: string): ParsedPackage[] {
  const packages: ParsedPackage[] = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
    const match = trimmed.match(/^([A-Za-z0-9_.\-]+)==([A-Za-z0-9._\-+]+)/);
    if (match) {
      packages.push({
        name: match[1],
        version: match[2],
        ecosystem: "PyPI",
        manifestFile: "requirements.txt",
      });
    }
  }
  return packages;
}

/** Parse go.mod for direct module requirements */
function parseGoMod(content: string): ParsedPackage[] {
  const packages: ParsedPackage[] = [];
  let inRequire = false;
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "require (") { inRequire = true; continue; }
    if (inRequire && trimmed === ")") { inRequire = false; continue; }
    const src = inRequire ? trimmed : (trimmed.startsWith("require ") ? trimmed.slice(8) : null);
    if (!src) continue;
    const parts = src.split(/\s+/);
    if (parts.length >= 2 && parts[1].startsWith("v")) {
      packages.push({
        name: parts[0],
        version: parts[1].replace(/^v/, ""),
        ecosystem: "Go",
        manifestFile: "go.mod",
      });
    }
  }
  return packages;
}

/** Parse Cargo.toml [dependencies] section */
function parseCargo(content: string): ParsedPackage[] {
  const packages: ParsedPackage[] = [];
  let inDeps = false;
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "[dependencies]" || trimmed === "[dev-dependencies]") {
      inDeps = true; continue;
    }
    if (trimmed.startsWith("[") && inDeps) { inDeps = false; continue; }
    if (!inDeps) continue;
    const match = trimmed.match(/^([a-z0-9_\-]+)\s*=\s*"([^"]+)"/);
    if (match) {
      packages.push({
        name: match[1],
        version: match[2].replace(/^[\^~>=]/, ""),
        ecosystem: "crates.io",
        manifestFile: "Cargo.toml",
      });
    }
  }
  return packages;
}

export function parseManifest(
  filePath: string,
  content: string
): ParsedPackage[] {
  const name = filePath.split("/").pop() || filePath;
  if (name === "package.json") return parsePackageJson(content);
  if (name === "requirements.txt") return parseRequirementsTxt(content);
  if (name === "go.mod") return parseGoMod(content);
  if (name === "Cargo.toml") return parseCargo(content);
  return [];
}

export const SUPPORTED_MANIFEST_FILES = [
  "package.json",
  "requirements.txt",
  "go.mod",
  "Cargo.toml",
];

/** Map CVSS score to severity label */
function cvssToSeverity(score: number | null): "critical" | "high" | "medium" | "low" | null {
  if (score === null) return null;
  if (score >= 9.0) return "critical";
  if (score >= 7.0) return "high";
  if (score >= 4.0) return "medium";
  return "low";
}

interface OsvDetails {
  id: string;
  summary?: string;
  details?: string;
  database_specific?: { severity?: string };
  severity?: Array<{ type: string; score: string }>;
  affected?: Array<{
    package?: { name?: string; ecosystem?: string };
    ranges?: Array<{ events?: Array<{ introduced?: string; fixed?: string }> }>;
  }>;
  references?: Array<{ url: string }>;
}

/** Compares "4.17.9" with "4.17.21" by numbers. */
function versionBefore(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^[v=^~]+/, "").split(/[-+]/)[0].split(".").map((n) => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  }
  return false;
}

export function readOsvDetails(vuln: OsvDetails, pkg: { name: string; version: string }): { severity: "critical" | "high" | "medium" | "low" | null; fixedVersion: string | null } {
  const named = vuln.database_specific?.severity?.toLowerCase();
  const severity =
    named === "critical" || named === "high" || named === "low" ? named
    : named === "moderate" || named === "medium" ? "medium"
    : cvssToSeverity(parseFloat(vuln.severity?.[0]?.score ?? "") || null);
  // One warning can cover several packages and several version lines: take this package's next fixed version
  const fixes = (vuln.affected ?? [])
    .filter((a) => !a.package?.name || a.package.name.toLowerCase() === pkg.name.toLowerCase())
    .flatMap((a) => a.ranges ?? [])
    .flatMap((r) => r.events ?? [])
    .map((e) => e.fixed)
    .filter((v): v is string => Boolean(v) && versionBefore(pkg.version, v!))
    .sort((x, y) => (versionBefore(x, y) ? -1 : 1));
  return { severity, fixedVersion: fixes[0] ?? null };
}

/**
 * Asks OSV which packages have known problems. The bulk answer only has ids, so the details
 * (how serious, fixed in which version) are looked up one by one after that.
 * Returns null when OSV couldn't be asked, which is not the same as "no problems".
 */
export async function queryOsvBatch(packages: ParsedPackage[], timeoutMs = 15000): Promise<DependencyFinding[] | null> {
  if (packages.length === 0) return [];
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch("https://api.osv.dev/v1/querybatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries: packages.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) }),
      signal,
    });
    if (!res.ok) {
      console.error(`[OSV] API returned ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { results: Array<{ vulns?: Array<{ id: string }> }> };

    const ids = [...new Set(data.results.flatMap((r) => (r?.vulns ?? []).map((v) => v.id)))];
    const details = new Map<string, OsvDetails>();
    const waiting = ids.slice(0, 200);
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        for (let id = waiting.pop(); id; id = waiting.pop()) {
          try {
            const one = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, { signal });
            if (one.ok) details.set(id, (await one.json()) as OsvDetails);
          } catch {
            // The warning itself is still worth showing without its details
          }
        }
      })
    );

    const findings: DependencyFinding[] = [];
    packages.forEach((pkg, i) => {
      for (const { id } of data.results[i]?.vulns ?? []) {
        const vuln = details.get(id);
        const { severity, fixedVersion } = vuln ? readOsvDetails(vuln, pkg) : { severity: null, fixedVersion: null };
        findings.push({
          packageName: pkg.name,
          installedVersion: pkg.version,
          ecosystem: pkg.ecosystem,
          manifestFile: pkg.manifestFile,
          vulnerability: { id, summary: vuln?.summary ?? null, severity, affectedVersionRange: null, fixedVersion, reference: vuln?.references?.[0]?.url ?? null },
          findingKey: `dep:${pkg.ecosystem}:${pkg.name}:${pkg.version}:${id}`,
        });
      }
    });
    return findings;
  } catch (err) {
    console.error("[OSV] Query failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
