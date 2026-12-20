import { BountyDetailView } from "@/components/bounties/bounty-detail";

export default async function BountyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BountyDetailView id={id} />;
}
