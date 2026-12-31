import { getInstallationAccessToken } from "@/lib/github/app";
import { scanFileContent } from "@/lib/security/secret-scanner";
import { parseManifest, queryOsvBatch, SUPPORTED_MANIFEST_FILES } from "@/lib/security/dependency-scanner";
import type { SecretFinding } from "@/lib/security/secret-scanner";
import type { DependencyFinding } from "@/lib/security/dependency-scanner";

export const MAX_REPO_SIZE_MB = 50;
export const MAX_FILES_TO_SCAN = 500;
/** The server stops everything after 60 seconds, so reading files must end well before that. */
export const SCAN_TIMEOUT_MS = 30_000;
const FILES_AT_ONCE = 10;
/** Pictures, fonts, archives and the like: nothing to read, and they only use up the file limit. */
const NOT_TEXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|svg|mp[34]|mov|webm|wav|ogg|pdf|zip|gz|tar|rar|7z|jar|exe|dll|so|dylib|bin|wasm|woff2?|ttf|otf|eot|psd|ai|map)$/i;

export interface RepoScanResult {
  secretFindings: SecretFinding[];
  dependencyFindings: DependencyFinding[];
  scannedFileCount: number;
  skippedFileCount: number;
  error: string | null;
  limitReached: boolean;
  /** Every file was read. Only then does a missing problem mean it was fixed. */
  allRead: boolean;
  packagesChecked: boolean;
}

interface GitHubTreeItem {
  path: string;
  type: string;
  size?: number;
  sha: string;
  url: string;
}

/**
 * Fetches the full repository file tree via GitHub REST API.
 * Uses the installation token (short-lived, scoped to read-only Contents access).
 * Never executes repository code.
 */
async function fetchRepoTree(
  token: string,
  ownerLogin: string,
  repoName: string,
  defaultBranch: string
): Promise<{ tree: GitHubTreeItem[]; truncated: boolean; error?: string }> {
  const url = `https://api.github.com/repos/${ownerLogin}/${repoName}/git/trees/${defaultBranch}?recursive=1`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });

  if (res.status === 409) {
    return { tree: [], truncated: false, error: "Repository is empty." };
  }

  if (!res.ok) {
    return { tree: [], truncated: false, error: `GitHub tree API returned HTTP ${res.status}.` };
  }

  const data = await res.json() as { tree: GitHubTreeItem[]; truncated: boolean };
  return { tree: data.tree || [], truncated: data.truncated || false };
}

/**
 * Fetches a single file's content from GitHub (decoded from base64).
 * Hard-limits file size to 1MB to prevent memory exhaustion.
 */
async function fetchFileContent(
  token: string,
  ownerLogin: string,
  repoName: string,
  filePath: string
): Promise<string | null | "failed"> {
  const url = `https://api.github.com/repos/${ownerLogin}/${repoName}/contents/${encodeURIComponent(filePath)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });

  if (!res.ok) return "failed";

  const data = await res.json() as { content?: string; encoding?: string; size?: number };
  if (!data.content || data.encoding !== "base64") return null;
  if (data.size && data.size > 1_048_576) return null; // 1MB

  try {
    return Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf-8");
  } catch {
    return null;
  }
}

/**
 * Scans a repository for secrets and dependency vulnerabilities.
 * - Read-only: only fetches file metadata and content via GitHub REST API.
 * - Never executes repository code or installs packages.
 * - Enforces total file count and timeout limits.
 */
export async function scanRepository(
  installationId: number,
  ownerLogin: string,
  repoName: string,
  defaultBranch: string
): Promise<RepoScanResult> {
  const tokenData = await getInstallationAccessToken(installationId);
  const token = tokenData.token;
  const startTime = Date.now();

  const { tree, truncated, error: treeError } = await fetchRepoTree(token, ownerLogin, repoName, defaultBranch);

  if (treeError) {
    return {
      secretFindings: [],
      dependencyFindings: [],
      scannedFileCount: 0,
      skippedFileCount: 0,
      error: treeError,
      limitReached: false,
      allRead: false,
      packagesChecked: false,
    };
  }

  const blobs = tree.filter((item) => item.type === "blob" && item.path && !NOT_TEXT.test(item.path));

  // Check repository size limit
  const totalSizeBytes = blobs.reduce((acc, f) => acc + (f.size || 0), 0);
  if (totalSizeBytes > MAX_REPO_SIZE_MB * 1024 * 1024) {
    return {
      secretFindings: [],
      dependencyFindings: [],
      scannedFileCount: 0,
      skippedFileCount: blobs.length,
      error: `Repository exceeds ${MAX_REPO_SIZE_MB}MB scanning limit.`,
      limitReached: true,
      allRead: false,
      packagesChecked: false,
    };
  }

  const secretFindings: SecretFinding[] = [];
  const manifestContents: Array<{ path: string; content: string }> = [];
  let scannedFileCount = 0;
  let skippedFileCount = 0;
  let limitReached = false;

  let failedFiles = 0;
  if (blobs.length > MAX_FILES_TO_SCAN) limitReached = true;

  // Files that list packages first, so the limits never leave them out
  const fileName = (path: string) => path.split("/").pop() || "";
  const isManifest = (path: string) => SUPPORTED_MANIFEST_FILES.includes(fileName(path));
  const queue = [...blobs].sort((a, b) => Number(isManifest(b.path)) - Number(isManifest(a.path))).slice(0, MAX_FILES_TO_SCAN);
  skippedFileCount += blobs.length - queue.length;

  const readNext = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (Date.now() - startTime > SCAN_TIMEOUT_MS) {
        limitReached = true;
        return;
      }
      const content = await fetchFileContent(token, ownerLogin, repoName, file.path).catch(() => "failed" as const);
      if (content === "failed") failedFiles++;
      if (!content || content === "failed") {
        skippedFileCount++;
        continue;
      }
      const name = fileName(file.path);
      if (!name.endsWith(".lock") && !name.endsWith(".sum")) secretFindings.push(...scanFileContent(content, file.path));
      if (isManifest(file.path)) manifestContents.push({ path: file.path, content });
      scannedFileCount++;
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, readNext));

  // Dependency scan: parse manifests and batch-query OSV
  const allPackages = manifestContents.flatMap(({ path, content }) =>
    parseManifest(path, content)
  );

  // Batch in chunks of 100 (OSV API limit guidance)
  const dependencyFindings: DependencyFinding[] = [];
  const BATCH_SIZE = 100;
  const allRead = !limitReached && !truncated && failedFiles === 0;
  let packagesChecked = allRead;
  for (let i = 0; i < allPackages.length; i += BATCH_SIZE) {
    if (Date.now() - startTime > SCAN_TIMEOUT_MS + 5_000) {
      packagesChecked = false;
      break;
    }
    const results = await queryOsvBatch(allPackages.slice(i, i + BATCH_SIZE), 10_000);
    if (results) dependencyFindings.push(...results);
    else packagesChecked = false;
  }

  return {
    secretFindings,
    dependencyFindings,
    scannedFileCount,
    skippedFileCount,
    error: null,
    limitReached,
    allRead,
    packagesChecked,
  };
}
