/** Addresses that belong to a hosting company: the user can't renew them, so there is nothing to remind about. */
const SHARED_HOSTS = [
  "vercel.app", "netlify.app", "pages.dev", "workers.dev", "github.io", "gitlab.io", "herokuapp.com", "onrender.com",
  "web.app", "firebaseapp.com", "appspot.com", "run.app", "fly.dev", "railway.app", "surge.sh", "azurewebsites.net",
  "azurestaticapps.net", "amazonaws.com", "amplifyapp.com", "cloudfront.net", "streamlit.app", "replit.app", "repl.co", "glitch.me",
  "ngrok.io", "ngrok.app", "ngrok-free.app", "deno.dev", "wixsite.com", "wordpress.com", "blogspot.com", "myshopify.com",
  "webflow.io", "framer.app", "framer.website", "lovable.app", "bolt.host", "hf.space", "supabase.co", "ondigitalocean.app",
  "pythonanywhere.com", "infinityfreeapp.com", "000webhostapp.com",
];

/** Second-level names used under country endings, like the "co" in example.co.in. */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu", "gen", "firm", "ind", "nic", "res", "ltd", "plc", "ne", "or", "go"]);

/** The part of an address its owner pays for, or null when it belongs to a hosting company. */
export function registrableDomain(hostname: string): { domain: string | null; sharedHost: boolean } {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (SHARED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { domain: null, sharedHost: true };
  const parts = host.split(".");
  if (parts.length < 2) return { domain: null, sharedHost: false };
  const tld = parts[parts.length - 1];
  const take = parts.length > 2 && tld.length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return { domain: parts.slice(-take).join("."), sharedHost: false };
}
