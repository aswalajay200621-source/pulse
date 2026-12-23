import { redirect } from "next/navigation";
import { EXPERT_TESTING } from "@/lib/features";

export default function ExpertsLayout({ children }: { children: React.ReactNode }) {
  if (!EXPERT_TESTING) redirect("/dashboard");
  return children;
}
