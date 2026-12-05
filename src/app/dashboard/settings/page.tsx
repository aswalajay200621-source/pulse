"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { GitHubIntegrationPanel } from "@/components/github/github-integration-panel";
import { User, Bell, Sliders, Shield, Save, CheckCircle2, AlertCircle } from "lucide-react";

export default function SettingsPage() {
  const [saved, setSaved] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Authenticated Profile state
  const [userId, setUserId] = React.useState<string | null>(null);
  const [fullName, setFullName] = React.useState("Alex Rivera");
  const [email, setEmail] = React.useState("alex@acmepay.io");
  const [company, setCompany] = React.useState("Acme Pay Inc.");

  // Notification settings
  const [emailAlerts, setEmailAlerts] = React.useState(true);
  const [slackWebhook, setSlackWebhook] = React.useState("");
  const [discordWebhook, setDiscordWebhook] = React.useState("");
  const [downConsecutive, setDownConsecutive] = React.useState("2");

  // Account Preferences
  const [timezone, setTimezone] = React.useState("UTC (Coordinated Universal Time)");
  const [retentionDays, setRetentionDays] = React.useState("90");

  const supabase = createClient();

  React.useEffect(() => {
    async function loadUserProfile() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (user) {
          setUserId(user.id);
          if (user.email) setEmail(user.email);
          if (user.user_metadata?.full_name) {
            setFullName(user.user_metadata.full_name);
          }

          // Fetch profile row from public.profiles table
          const { data: profile } = await supabase
            .from("profiles")
            .select("full_name, email")
            .eq("id", user.id)
            .single();

          if (profile?.full_name) {
            setFullName(profile.full_name);
          }
        }
      } catch {
        // Fall back to default demo values
      }
    }

    loadUserProfile();
  }, [supabase]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(false);
    setErrorMsg(null);
    setLoading(true);

    try {
      if (isSupabaseConfigured() && userId) {
        // Update user metadata in Supabase Auth
        await supabase.auth.updateUser({
          data: { full_name: fullName },
        });

        // Update profile in public.profiles table (enforced by RLS auth.uid() = id)
        const { error: profileError } = await supabase
          .from("profiles")
          .upsert({
            id: userId,
            full_name: fullName,
            email: email,
            updated_at: new Date().toISOString(),
          });

        if (profileError) {
          setErrorMsg(profileError.message);
          setLoading(false);
          return;
        }
      }

      setSaved(true);
      setTimeout(() => {
        setSaved(false);
      }, 3000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to update profile.";
      setErrorMsg(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/60 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Account & System Settings
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Manage your user profile, alerting channels, and account preferences.
          </p>
        </div>

        {saved && (
          <div className="inline-flex items-center gap-1.5 text-xs text-emerald-500 font-medium bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-md">
            <CheckCircle2 className="h-4 w-4" /> Changes saved successfully!
          </div>
        )}
      </div>

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="notifications">Notifications & Alerts</TabsTrigger>
          <TabsTrigger value="preferences">Account Preferences</TabsTrigger>
          <TabsTrigger value="github">GitHub App</TabsTrigger>
        </TabsList>

        {/* PROFILE TAB */}
        <TabsContent value="profile">
          <form onSubmit={handleSaveProfile}>
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold">User Profile</CardTitle>
                <CardDescription className="text-xs">
                  Your personal identity and administrative organization credentials
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {userId && (
                  <div className="rounded-md border border-border/60 bg-muted/30 p-2.5 text-xs">
                    <span className="font-semibold text-foreground">User ID (RLS Isolated): </span>
                    <span className="font-mono text-muted-foreground text-[11px]">{userId}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Full Name
                  </label>
                  <Input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Email Address
                  </label>
                  <Input
                    type="email"
                    disabled
                    value={email}
                    className="opacity-75 cursor-not-allowed bg-muted/40 font-mono text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Managed via Supabase Auth email verification.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Organization Name
                  </label>
                  <Input
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </div>
              </CardContent>
              <CardFooter className="border-t border-border/60 pt-4 flex justify-end">
                <Button type="submit" size="sm" disabled={loading} className="gap-1.5">
                  <Save className="h-3.5 w-3.5" />
                  {loading ? "Saving Profile..." : "Save Profile"}
                </Button>
              </CardFooter>
            </Card>
          </form>
        </TabsContent>

        {/* NOTIFICATIONS TAB */}
        <TabsContent value="notifications">
          <form onSubmit={handleSaveProfile}>
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold">Notification Channels</CardTitle>
                <CardDescription className="text-xs">
                  Where and when Pulse notifies your team during incidents
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex items-center justify-between rounded-lg border border-border/60 p-3">
                  <div>
                    <p className="text-xs font-semibold text-foreground">
                      Email Incident Notifications
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Send instantaneous alerts to {email} when endpoints fail
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={emailAlerts}
                    onChange={(e) => setEmailAlerts(e.target.checked)}
                    className="h-4 w-4 rounded border-border"
                  />
                </div>

                {/* Hidden until webhook delivery is wired
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Slack Incoming Webhook URL
                  </label>
                  <Input
                    value={slackWebhook}
                    onChange={(e) => setSlackWebhook(e.target.value)}
                    placeholder="https://hooks.slack.com/services/..."
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Direct incident escalation alerts into your team's on-call channel.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Discord Webhook URL (Optional)
                  </label>
                  <Input
                    value={discordWebhook}
                    onChange={(e) => setDiscordWebhook(e.target.value)}
                    placeholder="https://discord.com/api/webhooks/..."
                  />
                </div>
                */}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Incident Trigger Threshold
                  </label>
                  <select
                    value={downConsecutive}
                    onChange={(e) => setDownConsecutive(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="1">1 failed check (Immediate alert)</option>
                    <option value="2">2 consecutive failed checks (Recommended)</option>
                    <option value="3">3 consecutive failed checks</option>
                  </select>
                </div>
              </CardContent>
              <CardFooter className="border-t border-border/60 pt-4 flex justify-end">
                <Button type="submit" size="sm" className="gap-1.5">
                  <Save className="h-3.5 w-3.5" /> Save Alert Rules
                </Button>
              </CardFooter>
            </Card>
          </form>
        </TabsContent>

        {/* ACCOUNT PREFERENCES TAB */}
        <TabsContent value="preferences">
          <form onSubmit={handleSaveProfile}>
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold">Account Preferences</CardTitle>
                <CardDescription className="text-xs">
                  Display preferences, how long we keep your check history, and regional time standards
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Interface Theme
                  </label>
                  <div className="flex items-center gap-3">
                    <ThemeToggle />
                    <span className="text-xs text-muted-foreground">
                      Toggle between Dark, Light, and System Theme
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    Reporting Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="UTC (Coordinated Universal Time)">UTC (Coordinated Universal Time)</option>
                    <option value="America/New_York (EST/EDT)">America/New_York (EST/EDT)</option>
                    <option value="America/Los_Angeles (PST/PDT)">America/Los_Angeles (PST/PDT)</option>
                    <option value="Europe/London (GMT/BST)">Europe/London (GMT/BST)</option>
                    <option value="Asia/Tokyo (JST)">Asia/Tokyo (JST)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    How long we keep your check history
                  </label>
                  <select
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="30">30 days (Free tier)</option>
                    <option value="90">90 days (Pro tier - active)</option>
                    <option value="365">365 days (Enterprise tier)</option>
                  </select>
                </div>
              </CardContent>
              <CardFooter className="border-t border-border/60 pt-4 flex justify-end">
                <Button type="submit" size="sm" className="gap-1.5">
                  <Save className="h-3.5 w-3.5" /> Save Preferences
                </Button>
              </CardFooter>
            </Card>
          </form>
        </TabsContent>

        {/* GITHUB APP INTEGRATION TAB */}
        <TabsContent value="github">
          <GitHubIntegrationPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
