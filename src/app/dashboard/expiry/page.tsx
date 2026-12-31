"use client";

import { plainMessage } from "@/lib/plain-words";
import * as React from "react";
import {
  getExpiryOverviewData,
  createCredentialReminder,
  updateCredentialReminder,
  deleteExpiryItem,
  scanApplicationExpiries,
} from "@/app/actions/expiry";
import type {
  ApplicationRecord,
  ExpiryCategory,
  ExpiryItemRecord,
} from "@/lib/supabase/types";
import { StatCard, StatGrid } from "@/components/shared/stat-card";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ShieldCheck,
  AlertTriangle,
  XCircle,
  HelpCircle,
  RefreshCw,
  Plus,
  Trash2,
  Pencil,
  KeyRound,
} from "lucide-react";

const CATEGORY_LABELS: Record<ExpiryCategory, string> = {
  ssl_certificate: "Security certificate",
  domain: "Web address (domain)",
  api_key: "API key",
  oauth_token: "Login token",
  service_account: "Service Account",
  integration: "Third-Party Integration",
  other: "Other",
};

export default function ExpiryMonitoringPage() {
  const [items, setItems] = React.useState<ExpiryItemRecord[]>([]);
  const [applications, setApplications] = React.useState<ApplicationRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [scanning, setScanning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [filterApp, setFilterApp] = React.useState<string>("all");
  const [filterCategory, setFilterCategory] = React.useState<string>("all");

  // Modal / Form state for user-managed credential reminders
  const [showForm, setShowForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [category, setCategory] = React.useState<ExpiryCategory>("api_key");
  const [appId, setAppId] = React.useState<string>("");
  const [expiryDate, setExpiryDate] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getExpiryOverviewData();
    if (res.error) {
      setError("We couldn't load your expiry data. Please try refreshing.");
    } else {
      setItems(res.items ?? []);
      setApplications(res.applications ?? []);
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    loadData();
  }, [loadData]);

  const handleScan = async () => {
    setScanning(true);
    setError(null);
    const res = await scanApplicationExpiries();
    if (res.error) setError(res.limited ? res.error : "The scan couldn't complete. Please try again.");
    await loadData();
    setScanning(false);
  };

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setCategory("api_key");
    setAppId("");
    setExpiryDate("");
    setDescription("");
    setShowForm(false);
  };

  const handleEdit = (item: ExpiryItemRecord) => {
    setEditingId(item.id);
    setName(item.name);
    setCategory(item.category);
    setAppId(item.application_id ?? "");
    setExpiryDate(item.expiry_date ? item.expiry_date.slice(0, 10) : "");
    setDescription(item.description ?? "");
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const payload = {
      name,
      category,
      application_id: appId || null,
      expiry_date: expiryDate,
      description,
    };

    const res = editingId
      ? await updateCredentialReminder(editingId, payload)
      : await createCredentialReminder(payload);

    if (res.error) {
      setError("We couldn't save that. Please try again.");
    } else {
      resetForm();
      await loadData();
    }
    setSubmitting(false);
  };

  const handleDelete = async (id: string) => {
    const res = await deleteExpiryItem(id);
    if (res.error) setError("We couldn't delete that item. Please try again.");
    else await loadData();
  };

  const filteredItems = React.useMemo(() => {
    return items.filter((item) => {
      if (filterApp !== "all" && item.application_id !== filterApp) return false;
      if (filterCategory !== "all" && item.category !== filterCategory) return false;
      return true;
    });
  }, [items, filterApp, filterCategory]);

  const counts = React.useMemo(() => {
    return {
      expiringSoon: filteredItems.filter((i) => i.status === "expiring_soon").length,
      expired: filteredItems.filter((i) => i.status === "expired").length,
      healthy: filteredItems.filter((i) => i.status === "healthy").length,
      unknown: filteredItems.filter((i) => i.status === "unknown" || i.status === "error").length,
    };
  }, [filteredItems]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/60 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Expiry dates
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            See when your security certificate, web address and keys run out, so you can renew them in time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleScan}
            disabled={scanning}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
            {scanning ? "Checking dates..." : "Check dates now"}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="h-8 gap-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Add a reminder
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-500">
          {error}
        </div>
      )}

      {/* Overview KPIs */}
      <StatGrid>
        <StatCard
          title="Expiring Soon"
          value={String(counts.expiringSoon)}
          subtitle="Within 30 days"
          icon={<AlertTriangle className="h-4 w-4 text-amber-500" />}
        />
        <StatCard
          title="Expired"
          value={String(counts.expired)}
          subtitle="Renew these now"
          icon={<XCircle className="h-4 w-4 text-red-500" />}
        />
        <StatCard
          title="Healthy"
          value={String(counts.healthy)}
          subtitle="More than 30 days remaining"
          icon={<ShieldCheck className="h-4 w-4 text-emerald-500" />}
        />
        <StatCard
          title="Date unknown"
          value={String(counts.unknown)}
          subtitle="We couldn&apos;t find the date"
          icon={<HelpCircle className="h-4 w-4 text-muted-foreground" />}
        />
      </StatGrid>

      {/* Add / Edit reminder Form */}
      {showForm && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <KeyRound className="h-4 w-4" />
              {editingId ? "Edit reminder" : "New reminder"}
            </CardTitle>
            <CardDescription className="text-xs">
              Only the name and date. Never type the real key or password here.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium mb-1">Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Stripe key"
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-xs"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Type *</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpiryCategory)}
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-xs"
                >
                  <option value="api_key">API key</option>
                  <option value="oauth_token">Login token</option>
                  <option value="service_account">Service Account</option>
                  <option value="integration">Third-Party Integration</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">App</label>
                <select
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-xs"
                >
                  <option value="">None</option>
                  {applications.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Expiry Date *</label>
                <input
                  type="date"
                  required
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Optional Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Notes, or who to contact (no passwords)"
                  className="w-full h-9 rounded-md border border-border bg-background px-3 text-xs"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={resetForm}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={submitting}>
                  {submitting ? "Saving..." : editingId ? "Update Reminder" : "Save Reminder"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Filters & Table */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-sm font-semibold">Everything with an expiry date</CardTitle>
            <CardDescription className="text-xs">
              Pulse checks these dates every day and reminds you 30 days, 7 days and 1 day before, and on the day itself. Certificates that renew themselves only get the last reminders.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterApp}
              onChange={(e) => setFilterApp(e.target.value)}
              className="h-8 rounded-md border border-border bg-card px-2.5 text-xs max-sm:h-9 max-sm:min-w-0 max-sm:flex-1"
            >
              <option value="all">All Applications</option>
              {applications.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="h-8 rounded-md border border-border bg-card px-2.5 text-xs max-sm:h-9 max-sm:min-w-0 max-sm:flex-1"
            >
              <option value="all">All Categories</option>
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Loading expiry items...</div>
          ) : filteredItems.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              Nothing here yet. Click &ldquo;Check dates now&rdquo; or add a reminder.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs max-sm:block">
                <thead className="border-y border-border/70 bg-muted/40 font-mono text-[11px] uppercase text-muted-foreground max-sm:hidden">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Item</th>
                    <th className="py-2.5 px-4 font-medium">Category</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Expiry Date</th>
                    <th className="py-2.5 px-4 font-medium">Remaining</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 max-sm:block max-sm:border-t max-sm:border-border/60">
                  {filteredItems.map((item) => {
                    const statusColor =
                      item.status === "healthy"
                        ? "text-emerald-500"
                        : item.status === "expiring_soon"
                        ? "text-amber-500"
                        : item.status === "expired" || item.status === "error"
                        ? "text-red-500"
                        : "text-muted-foreground";

                    return (
                      <tr key={item.id} className="hover:bg-muted/30 transition-colors max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-5 max-sm:py-4">
                        <td className="py-3 px-4 max-sm:order-1 max-sm:min-w-0 max-sm:break-words max-sm:p-0">
                          <div className="font-medium text-foreground">{item.name}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.issuer ? `Issued by: ${item.issuer}` : item.description || item.target_host || "Added by you"}
                          </div>
                          {item.error_message && (
                            <div className={`text-[11px] mt-0.5 ${item.status === "unknown" ? "text-muted-foreground" : "text-red-500"}`}>{plainMessage(item.error_message)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] max-sm:order-3 max-sm:p-0 max-sm:text-xs max-sm:text-muted-foreground">
                          {CATEGORY_LABELS[item.category]}
                        </td>
                        <td className={`py-3 px-4 font-mono font-semibold uppercase max-sm:order-2 max-sm:self-start max-sm:p-0 max-sm:text-right max-sm:text-[11px] ${statusColor}`}>
                          {item.status.replace("_", " ")}
                        </td>
                        <td className="py-3 px-4 font-mono max-sm:order-5 max-sm:p-0 max-sm:text-muted-foreground">
                          <span className="sm:hidden">{item.expiry_date ? "Until " : "Date "}</span>
                          {item.expiry_date
                            ? new Date(item.expiry_date).toLocaleDateString()
                            : "Unknown"}
                        </td>
                        <td className="py-3 px-4 font-mono max-sm:order-4 max-sm:p-0 max-sm:text-right">
                          {item.days_remaining !== null ? `${item.days_remaining}d` : <span className="max-sm:hidden">—</span>}
                          {item.days_remaining !== null && <span className="sm:hidden"> left</span>}
                        </td>
                        <td className="py-3 px-4 text-right max-sm:order-6 max-sm:p-0">
                          <div className="inline-flex items-center gap-1">
                            {item.source === "manual" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleEdit(item)}
                                className="h-7 w-7 p-0 max-sm:h-9 max-sm:w-9"
                                title="Edit reminder"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDelete(item.id)}
                              className="h-7 w-7 p-0 text-red-500 hover:text-red-600 max-sm:h-9 max-sm:w-9"
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
