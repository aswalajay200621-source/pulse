import { buildSetupPrompt, isBrowserOnly, type Framework, type SetupOptions } from "./templates";
import { buildHealthPrompt } from "./health-prompt";

/** "https://blood-donation-pi.vercel.app/x" gives "Blood Donation Pi", so nobody has to think of a name. */
export function nameFromAddress(address: string): string {
  try {
    const host = new URL(address).hostname.replace(/^www\./, "");
    const words = host.split(".")[0].split(/[-_]+/).filter(Boolean);
    const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    return name.length >= 2 ? name.slice(0, 60) : host;
  } catch {
    return "";
  }
}

/** People type "myapp.com": that is https. */
export function fullAddress(typed: string): string {
  const t = typed.trim();
  return !t || /^[a-z][a-z\d+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

/** One set of instructions that connects both errors and the backend check. */
export function buildQuickPrompt(framework: Framework, options: SetupOptions, appOrigin: string): string {
  return [
    "Connect this app to Pulse (a monitoring tool). There are two parts. Do both, one after the other.",
    "",
    "########## PART 1: ERRORS AND SPEED ##########",
    "",
    buildSetupPrompt(framework, options).trimEnd(),
    "",
    "########## PART 2: BACKEND AND DATABASE ##########",
    "",
    isBrowserOnly(framework)
      ? "Only do this part if this project has its own server code. If it is only a website in the browser, skip it and tell me that you skipped it."
      : "Part 1 already added a check page. Keep its Pulse lines, and make it test the database too, as described here. If the app has no database, leave the page as it is.",
    "",
    buildHealthPrompt({ address: `${appOrigin}/api/health` }),
  ].join("\n");
}
