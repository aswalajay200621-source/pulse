import Link from "next/link";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";

const EXAMPLES = [
  {
    level: "Critical",
    color: "text-rose-500",
    examples: [
      "Reading or modifying any other user's private data or account without permission.",
      "Bypassing payment checkout to get paid items for free.",
      "Admin panel accessible to normal users.",
    ],
  },
  {
    level: "High",
    color: "text-amber-500",
    examples: [
      "A harmful script saved in the app that runs for other users (stored XSS).",
      "A way to take over someone else&apos;s account.",
      "Discount code or wallet balance manipulation.",
    ],
  },
  {
    level: "Medium",
    color: "text-blue-500",
    examples: [
      "A harmful script that only runs if someone clicks a bad link (reflected XSS).",
      "Missing authorization check on a non-sensitive action.",
      "CSRF on profile settings.",
    ],
  },
  {
    level: "Low",
    color: "text-muted-foreground",
    examples: [
      "Minor information disclosure with no direct exploit path.",
      "Missing rate limit on a non-critical form.",
    ],
  },
];

export default function SeverityGuidePage() {
  return (
    <div className="max-w-3xl space-y-6">
      <Link href="/dashboard/experts" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Experts
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">How serious is a problem?</h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {EXAMPLES.map((item) => (
          <Card key={item.level}>
            <CardHeader className="pb-2">
              <CardTitle className={`text-sm font-semibold ${item.color}`}>{item.level}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc pl-4 space-y-1 text-xs text-muted-foreground">
                {item.examples.map((ex, i) => <li key={i}>{ex}</li>)}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
