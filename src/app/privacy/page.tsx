import type { Metadata } from "next";
import { ContactEmail, LegalPage, List, Section } from "@/components/legal/legal-page";
import { legalContact } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy Policy · PULSE" };

export default function PrivacyPage() {
  const { operator, grievanceOfficer } = legalContact();
  return (
    <LegalPage title="Privacy Policy">
      <p>
        This policy explains what data PULSE collects, why, who can see it, how long we keep it and your rights.
        PULSE is operated by {operator} from India. &quot;We&quot; and &quot;us&quot; mean PULSE.
      </p>

      <Section n={1} title="Data we collect">
        <List>
          <li><strong>Your account:</strong> name and email. Passwords are handled by our authentication provider and stored only as secure hashes.</li>
          <li><strong>Apps you add:</strong> name, URL, settings, and a GitHub repository link if you connect one (read-only).</li>
          <li><strong>Monitoring results:</strong> status codes, response times, SSL and domain expiry dates, public security headers, and short health-check responses (secrets removed).</li>
          <li><strong>Security scans:</strong> findings from header scans, and from Deep Scan for domains you have verified.</li>
          <li><strong>Login flow check (optional):</strong> the throwaway test account you give us, with its password encrypted (AES-256-GCM), used only for that check and deletable at any time. We never ask for admin, database or private keys.</li>
          <li>
            <strong>Error reports (if you install a PULSE SDK):</strong> error name and message, a stack trace, the page or route
            (without query strings), browser or runtime family, release and environment labels, and up to 30
            &quot;breadcrumbs&quot; before the error: clicks (element type and a short label such as a button&apos;s text),
            page changes, network request URLs (without query strings) with status codes, and console warnings. Source maps you upload are used only to make your stack traces readable.
          </li>
          <li><strong>Performance data (browser SDK):</strong> page load timings (LCP, INP, CLS, FCP, TTFB, load time), the path of each page, and API call paths, durations and status codes. Numbers and IDs in URLs are grouped (for example /users/:id).</li>
          <li><strong>Bug bounties:</strong> what you post (title, description, reward, and the error details you choose to include), claims (plan and optional GitHub username), fix links and review notes.</li>
          <li><strong>Public status pages (optional):</strong> a random link and the title you choose. Only uptime and incident history are shown publicly.</li>
        </List>
      </Section>

      <Section n={2} title="Data about your own users">
        <p>
          When you install a PULSE SDK, PULSE processes error and performance data from your website or app&apos;s visitors
          on your behalf. Before storing it, we automatically remove emails, tokens, API keys, card-like numbers and query
          strings. We never store visitors&apos; IP addresses, cookies, request bodies, headers or user IDs.
        </p>
        <p>
          You decide to collect this data, so you are responsible for telling your users about it (for example in your own
          privacy policy) and for not deliberately putting personal data into error messages.
        </p>
      </Section>

      <Section n={3} title="How we use data">
        <List>
          <li>To run the service: checks, alerts, emails, reports, status pages and the bounty marketplace.</li>
          <li>To keep PULSE secure and prevent abuse (for example rate limits).</li>
          <li>To fix problems and improve PULSE.</li>
        </List>
        <p>We do not sell your data, show ads, or use advertising trackers.</p>
      </Section>

      <Section n={4} title="Who can see your data">
        <List>
          <li><strong>Only you</strong> can see your apps, monitoring results, scans, errors and performance data.</li>
          <li><strong>Bounties:</strong> a bounty you post (and the error details you chose to include) is visible to all signed-in PULSE users. When you pick a fixer, or are picked, your account email is shown to the other person so you can agree on payment.</li>
          <li><strong>Public status pages and badges:</strong> uptime only, and only if you turn them on.</li>
          <li>
            <strong>Service providers</strong> who run parts of PULSE for us: Supabase (database and sign-in), Vercel (hosting),
            Brevo (email), and GitHub (only if you connect it). They may process data outside India.
          </li>
          <li><strong>Slack, Discord, Microsoft Teams, Google Chat or Telegram:</strong> if you connect one, we send your alerts (app name, title and short description) to the place you chose.</li>
          <li><strong>Notifications on your phone or computer:</strong> if you turn them on, your alerts travel through your browser&apos;s own notification service (Google, Apple, Mozilla or Microsoft). They are encrypted, so that service can&apos;t read them.</li>
          <li>Authorities, only when the law requires it.</li>
        </List>
      </Section>

      <Section n={5} title="How long we keep data">
        <List>
          <li>Individual error events: deleted automatically after 30 days (error summaries stay until you delete the app).</li>
          <li>Performance data: deleted automatically after 30 days.</li>
          <li>Daily health scores: deleted automatically after 90 days.</li>
          <li>Everything else: kept while your account and app exist. Deleting an app deletes its data.</li>
          <li>Account deletion: email us and we delete your account and all its data within 30 days.</li>
        </List>
      </Section>

      <Section n={6} title="Your rights">
        <p>
          Under India&apos;s Digital Personal Data Protection Act, 2023 (and the GDPR, if it applies to you) you can ask us to:
          access your data, correct it, delete it, or withdraw consent. You can also nominate someone to act for you, and
          raise a complaint (see section 10). Email us at <ContactEmail /> and we will reply within 30 days.
        </p>
      </Section>

      <Section n={7} title="Security">
        <p>
          Data is encrypted in transit (HTTPS). Each account can only read its own data (database row-level security).
          Keys you create are stored hashed, and the login flow check password is encrypted. No system is perfectly secure;
          if a breach affects your data, we will tell you and the authorities as the law requires.
        </p>
      </Section>

      <Section n={8} title="Children">
        <p>PULSE is for people aged 18 and over. We do not knowingly collect data from children.</p>
      </Section>

      <Section n={9} title="Changes">
        <p>If we change this policy in an important way, we will tell you by email or in the dashboard before it applies.</p>
      </Section>

      <Section n={10} title="Contact and grievance officer">
        <p>
          For privacy questions, data requests or complaints, contact the grievance officer, {grievanceOfficer}, at{" "}
          <ContactEmail />. We acknowledge complaints within 24 hours and resolve them within 15 days.
        </p>
      </Section>
    </LegalPage>
  );
}
