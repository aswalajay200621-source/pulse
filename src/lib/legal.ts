/**
 * Legal page settings. Set these in Vercel (Project → Settings → Environment Variables),
 * then redeploy:
 *   PULSE_CONTACT_EMAIL     public email for privacy, legal and grievance requests
 *   PULSE_OPERATOR_NAME     who runs PULSE (your name or registered business name)
 *   PULSE_GRIEVANCE_OFFICER name of the grievance officer (India IT Rules); defaults to the operator
 */
export const LEGAL_UPDATED = "December 20, 2026";

export function legalContact() {
  const email = (process.env.PULSE_CONTACT_EMAIL || "").trim() || null;
  const operator = (process.env.PULSE_OPERATOR_NAME || "").trim() || "the PULSE team";
  const grievanceOfficer = (process.env.PULSE_GRIEVANCE_OFFICER || "").trim() || operator;
  return { email, operator, grievanceOfficer };
}
