import type { Metadata } from "next";
import Link from "next/link";
import { ContactEmail, LegalPage, List, Section } from "@/components/legal/legal-page";
import { legalContact } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of Service · PULSE" };

export default function TermsPage() {
  const { operator } = legalContact();
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms are an agreement between you and PULSE, operated by {operator} from India. By creating an account or
        using PULSE you agree to them. Please also read the <Link href="/privacy" className="underline text-foreground">Privacy Policy</Link>.
      </p>

      <Section n={1} title="Who can use PULSE">
        <List>
          <li>You must be at least 18 years old.</li>
          <li>You may not use PULSE if you are on a government sanctions list or in a country where the law forbids it.</li>
          <li>If you use PULSE for a company, you confirm you may accept these terms for it.</li>
        </List>
      </Section>

      <Section n={2} title="Your account">
        <p>Keep your login and keys secure. You are responsible for what happens in your account. Tell us at once if you think someone else has access.</p>
      </Section>

      <Section n={3} title="Only monitor and scan what you are allowed to">
        <List>
          <li>You may only add websites, domains and servers that you own or have clear permission to monitor and scan.</li>
          <li>Deep Scan and login flow checks only run on domains you have verified you control.</li>
          <li>Scanning or testing systems without permission may be a crime (for example under sections 43 and 66 of India&apos;s Information Technology Act, 2000). We will suspend accounts that do this.</li>
        </List>
      </Section>

      <Section n={4} title="Acceptable use">
        <p>Do not:</p>
        <List>
          <li>attack, overload or try to break into PULSE or anyone else&apos;s systems;</li>
          <li>get around limits, keys or security controls;</li>
          <li>send fake, spam or excessive data to PULSE;</li>
          <li>use PULSE for anything illegal, harmful or misleading;</li>
          <li>post passwords, private keys or other people&apos;s personal data in bounties or error reports.</li>
        </List>
      </Section>

      <Section n={5} title="Data from your own users">
        <p>
          If you install a PULSE SDK, you control what your site or app sends us. You are responsible for telling your users
          about it and for having a lawful reason to collect it. See the Privacy Policy for what we store and remove.
        </p>
      </Section>

      <Section n={6} title="Bug Bounty Marketplace (beta)">
        <List>
          <li><strong>PULSE only connects people.</strong> An owner posts a bounty and a fixer works on it. The agreement is between the owner and the fixer. PULSE is not a party to it, and fixers are not PULSE employees, contractors or agents.</li>
          <li><strong>Payments are arranged directly.</strong> During the beta PULSE does not hold or send money. PULSE is not responsible if a payment is not made, or for the quality of a fix.</li>
          <li><strong>Owners</strong> may only post problems in code they own or control, should give fixers the least access needed, and must never share passwords, secret keys or customer data.</li>
          <li><strong>Fixers</strong> must keep everything they learn about the owner&apos;s project confidential, use any access only for the fix, delete copies of the owner&apos;s code and data when finished, and never test or attack the owner&apos;s systems beyond what was agreed.</li>
          <li><strong>Who owns the fix:</strong> unless the owner and fixer agree otherwise in writing, the fixer gives the owner a permanent, worldwide, royalty-free right to use, change and share the fix. The fixer confirms the fix is their own work (or properly licensed) and does not break anyone else&apos;s rights.</li>
          <li><strong>Public credit:</strong> a fixer may show a fix publicly only if the owner allowed public credit on that bounty, and never the owner&apos;s private code.</li>
          <li><strong>Taxes:</strong> each person is responsible for their own taxes on rewards.</li>
          <li>We may remove bounties, claims or accounts that break these rules.</li>
        </List>
      </Section>

      <Section n={7} title="Free beta, no guarantees">
        <p>
          PULSE is currently free and in beta. We work hard to keep it accurate and available, but it is provided &quot;as is&quot;:
          checks can be delayed or miss problems, and PULSE does not guarantee your app is free of bugs or security holes.
          Do not rely on PULSE as your only safety measure.
        </p>
      </Section>

      <Section n={8} title="Limitation of liability">
        <p>
          As far as the law allows, PULSE is not liable for indirect or consequential losses (such as lost profits or data), or
          for disputes between bounty owners and fixers. Our total liability for any claim is limited to the greater of the
          amount you paid us in the 3 months before the claim, or ₹5,000.
        </p>
      </Section>

      <Section n={9} title="Ending your use">
        <p>
          You can stop using PULSE at any time and ask us to delete your account. We may suspend or close accounts that break
          these terms or put others at risk.
        </p>
      </Section>

      <Section n={10} title="Changes">
        <p>We may update these terms. If a change is important, we will tell you before it applies. Continuing to use PULSE means you accept the new terms.</p>
      </Section>

      <Section n={11} title="Law and disputes">
        <p>
          These terms are governed by the laws of India. We will first try to settle any dispute by talking to you. If that
          fails, the courts of India have jurisdiction.
        </p>
      </Section>

      <Section n={12} title="Contact">
        <p>Questions or complaints: <ContactEmail />.</p>
      </Section>
    </LegalPage>
  );
}
