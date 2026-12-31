/** Turns what someone typed into a clean https://github.com/... link, or null if it isn't one. */
export function githubRepoLink(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > 300) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!["github.com", "www.github.com"].includes(url.hostname.toLowerCase()) || url.port || url.username) return null;
    return `https://github.com${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
