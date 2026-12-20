import { getApplications } from "@/app/actions/applications";
import { getErrorGroupForBounty } from "@/app/actions/bounties";
import { NewBountyForm } from "@/components/bounties/new-bounty-form";

export default async function NewBountyPage({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
  const { group } = await searchParams;
  const [apps, prefill] = await Promise.all([
    getApplications(),
    group ? getErrorGroupForBounty(group) : Promise.resolve(null),
  ]);

  return (
    <NewBountyForm
      apps={(apps.success && apps.data ? apps.data : []).map((a) => ({ id: a.id, name: a.name }))}
      errorGroupId={prefill && prefill.success ? group! : null}
      prefill={prefill && prefill.success ? prefill.data : null}
      prefillError={prefill && !prefill.success ? prefill.error : null}
    />
  );
}
