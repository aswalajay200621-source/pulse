/** Features that are switched off until they are ready for the public. */

/** Set NEXT_PUBLIC_GOOGLE_SIGN_IN=on in Vercel after turning Google on in Supabase, then redeploy. */
export const GOOGLE_SIGN_IN = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === "on";

/** Expert testing: its database rules (migration 09) loop, so requests and reports can't load. Fix those first. */
export const EXPERT_TESTING: boolean = false;
