"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fullAddress, nameFromAddress } from "@/lib/setup/quick-prompt";
import {
  getApplications,
  createApplication,
  updateApplication,
  deleteApplication,
} from "@/app/actions/applications";
import { ApplicationRecord } from "@/lib/supabase/types";
import { EmptyState } from "@/components/shared/empty-state";
import { SupabaseNotice } from "@/components/shared/supabase-notice";
import { Button } from "@/components/ui/button";
import { SiteViewer } from "@/components/shared/site-viewer";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { BulkImportDialog } from "@/components/dashboard/bulk-import-dialog";
import {
  Plus,
  Search,
  Eye,
  Server,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  Pencil,
  Trash2,
  Power,
  Upload,
} from "lucide-react";

function GithubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}

const MAX_APPS = 3;

function IconButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        danger ? "hover:text-rose-600 dark:hover:text-rose-400" : "hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}

function AppRow({ app, onToggle, onEdit, onDelete }: { app: ApplicationRecord; onToggle: () => void; onEdit: () => void; onDelete: () => void }) {
  const on = app.monitoring_enabled;
  const [viewing, setViewing] = React.useState(false);
  const link = "relative z-10 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    // The name's link covers the whole row; the other links and buttons sit above it.
    <li className="relative flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-foreground/25 sm:flex-row sm:items-center sm:gap-6 sm:px-6 sm:py-5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <Link href={`/dashboard/applications/${app.id}`} className="min-w-0 truncate text-[15px] font-semibold text-foreground after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
            {app.name}
          </Link>
          <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", on ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
            <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-emerald-500" : "bg-muted-foreground/50")} />
            {on ? "Active" : "Paused"}
          </span>
        </div>
        {app.description && <p className="mt-1 line-clamp-1 text-[13px] text-muted-foreground">{app.description}</p>}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground">
          <button type="button" title="See your site" onClick={() => setViewing(true)} className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5", link)}>
            <span className="truncate">{app.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
            <Eye aria-hidden className="h-3.5 w-3.5 shrink-0" />
          </button>
          {app.github_repository_url && (
            <Link href={`/dashboard/applications/${app.id}?tab=code`} className={cn("inline-flex items-center gap-1.5", link)}>
              <GithubIcon className="h-3.5 w-3.5" /> GitHub linked
            </Link>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3 sm:border-0 sm:pt-0">
        <div className="relative z-10 -ml-2.5 flex items-center gap-0.5 sm:ml-0">
          <IconButton label={on ? `Pause checks for ${app.name}` : `Start checks for ${app.name}`} onClick={onToggle}><Power className="h-4 w-4" /></IconButton>
          <IconButton label={`Edit ${app.name}`} onClick={onEdit}><Pencil className="h-4 w-4" /></IconButton>
          <IconButton label={`Delete ${app.name}`} danger onClick={onDelete}><Trash2 className="h-4 w-4" /></IconButton>
        </div>
        <span aria-hidden className="flex items-center gap-1.5 border-border/70 text-[13px] font-medium text-foreground sm:border-l sm:py-1.5 sm:pl-5">
          Open <ArrowRight className="h-4 w-4" />
        </span>
      </div>
      {viewing && <SiteViewer title={app.name} url={app.url} applicationId={app.id} onClose={() => setViewing(false)} />}
    </li>
  );
}

export default function MyApplicationsPage() {
  const router = useRouter();
  const [apps, setApps] = React.useState<ApplicationRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [search, setSearch] = React.useState("");

  // Modals state
  const [showAddModal, setShowAddModal] = React.useState(false);
  const [showEditModal, setShowEditModal] = React.useState(false);
  const [showDeleteModal, setShowDeleteModal] = React.useState(false);
  const [showImportModal, setShowImportModal] = React.useState(false);
  const [selectedApp, setSelectedApp] = React.useState<ApplicationRecord | null>(null);

  // Form states
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [githubRepo, setGithubRepo] = React.useState("");
  const [formLoading, setFormLoading] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [formSuccess, setFormSuccess] = React.useState<string | null>(null);

  const fetchApps = React.useCallback(async () => {
    const res = await getApplications().catch(() => null);
    if (res?.success && res.data) setApps(res.data);
    setLoadFailed(!res?.success);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    fetchApps();
  }, [fetchApps]);

  const resetForm = () => {
    setName("");
    setUrl("");
    setDescription("");
    setGithubRepo("");
    setFormError(null);
    setFormSuccess(null);
  };

  const handleOpenAdd = () => {
    resetForm();
    setShowAddModal(true);
  };

  const handleOpenEdit = (app: ApplicationRecord) => {
    resetForm();
    setSelectedApp(app);
    setName(app.name);
    setUrl(app.url);
    setDescription(app.description || "");
    setGithubRepo(app.github_repository_url || "");
    setShowEditModal(true);
  };

  const handleOpenDelete = (app: ApplicationRecord) => {
    setSelectedApp(app);
    setShowDeleteModal(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormLoading(true);

    const address = fullAddress(url);
    const res = await createApplication({
      name: name.trim() || nameFromAddress(address),
      url: address,
      description: description || undefined,
      github_repository_url: githubRepo || undefined,
    });

    if (!res.success) {
      setFormError(res.error || "Failed to create application.");
      setFormLoading(false);
      return;
    }

    // Straight to the app, where the first checks run and the rest gets connected
    router.push(`/dashboard/applications/${res.data!.id}?tab=start`);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApp) return;

    setFormError(null);
    setFormLoading(true);

    const res = await updateApplication(selectedApp.id, {
      name,
      url,
      description,
      github_repository_url: githubRepo,
    });

    if (!res.success) {
      setFormError(res.error || "Failed to update application.");
      setFormLoading(false);
      return;
    }

    setFormSuccess("Application details updated!");
    setFormLoading(false);
    await fetchApps();
    setTimeout(() => {
      setShowEditModal(false);
      resetForm();
    }, 1000);
  };

  const handleDelete = async () => {
    if (!selectedApp) return;
    setFormLoading(true);

    const res = await deleteApplication(selectedApp.id);
    if (!res.success) {
      alert(res.error || "Failed to delete application.");
      setFormLoading(false);
      return;
    }

    setFormLoading(false);
    setShowDeleteModal(false);
    setSelectedApp(null);
    await fetchApps();
  };

  const handleToggleMonitoring = async (app: ApplicationRecord) => {
    const updatedStatus = !app.monitoring_enabled;
    // Optimistic local update
    setApps((prev) =>
      prev.map((a) =>
        a.id === app.id ? { ...a, monitoring_enabled: updatedStatus } : a
      )
    );

    const res = await updateApplication(app.id, {
      monitoring_enabled: updatedStatus,
    });

    if (!res.success) {
      // Revert if failed
      setApps((prev) =>
        prev.map((a) =>
          a.id === app.id ? { ...a, monitoring_enabled: app.monitoring_enabled } : a
        )
      );
      alert(res.error || "Failed to toggle monitoring.");
    }
  };

  const filteredApps = apps.filter((app) => {
    return (
      app.name.toLowerCase().includes(search.toLowerCase()) ||
      app.url.toLowerCase().includes(search.toLowerCase()) ||
      (app.description && app.description.toLowerCase().includes(search.toLowerCase()))
    );
  });

  const quotaReached = apps.length >= MAX_APPS;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-border/60 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">My Applications</h1>
            {!loading && !loadFailed && <span className="text-[13px] text-muted-foreground">{apps.length} of {MAX_APPS} used</span>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {quotaReached ? `You've used all ${MAX_APPS} places. To add a new app, delete one first.` : "The websites and apps Pulse watches for you."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setShowImportModal(true)} disabled={quotaReached} title="Add several at once" className="gap-1.5">
            <Upload aria-hidden className="h-4 w-4" /> Import
          </Button>
          <Button onClick={handleOpenAdd} disabled={quotaReached} className="gap-1.5">
            <Plus aria-hidden className="h-4 w-4" /> Add application
          </Button>
        </div>
      </div>

      <SupabaseNotice />

      {apps.length > 0 && (
        <div className="relative max-w-sm">
          <Search aria-hidden className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Search your apps" placeholder="Search your apps..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
      )}

      {loading ? (
        <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl border border-border/70 bg-card" />
      ) : loadFailed && !apps.length ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">We couldn&apos;t load your apps. Refresh the page to try again.</p>
      ) : filteredApps.length === 0 ? (
        <EmptyState
          icon={<Server className="h-6 w-6" />}
          title={apps.length === 0 ? "No applications yet" : "No matches found"}
          description={
            apps.length === 0
              ? "Add your first website or app. Pulse starts checking it right away."
              : `No app matches "${search}".`
          }
          actionLabel={apps.length === 0 ? "Add your first application" : "Clear search"}
          onAction={apps.length === 0 ? handleOpenAdd : () => setSearch("")}
        />
      ) : (
        <ul className="space-y-3">
          {filteredApps.map((app) => (
            <AppRow key={app.id} app={app} onToggle={() => handleToggleMonitoring(app)} onEdit={() => handleOpenEdit(app)} onDelete={() => handleOpenDelete(app)} />
          ))}
        </ul>
      )}

      {/* ADD APPLICATION MODAL */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <form onSubmit={handleCreate}>
          <DialogHeader>
            <DialogTitle>Add an app</DialogTitle>
            <DialogDescription>
              Only the web address is needed. Pulse shows you the first results in about a minute.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {formError && (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formSuccess}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="new-app-url" className="text-xs font-medium text-foreground">Web address</label>
              <Input id="new-app-url" required autoFocus inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="myapp.com" value={url} onChange={(e) => setUrl(e.target.value)} />
              <p className="text-[11px] text-muted-foreground">
                It must be an address anyone can open. An app that only runs on your own computer can&apos;t be checked.
              </p>
            </div>

            <details>
              <summary className="cursor-pointer rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Name and GitHub link (optional)</summary>
              <div className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="new-app-name" className="text-xs font-medium text-foreground">Name</label>
                  <Input id="new-app-name" placeholder={nameFromAddress(fullAddress(url)) || "My Shop"} value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="new-app-github" className="text-xs font-medium text-foreground">GitHub link</label>
                  <Input id="new-app-github" placeholder="https://github.com/you/your-app" value={githubRepo} onChange={(e) => setGithubRepo(e.target.value)} />
                </div>
              </div>
            </details>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAddModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={formLoading}>
              {formLoading ? "Adding..." : "Add and check it"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* EDIT APPLICATION MODAL */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <form onSubmit={handleUpdate}>
          <DialogHeader>
            <DialogTitle>Edit Application Details</DialogTitle>
            <DialogDescription>
              Change the name, web address or GitHub link.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {formError && (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formSuccess}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Application Name
              </label>
              <Input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Web address
</label>
              <Input
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                Pulse checks that a new address works before saving it.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Description
              </label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                GitHub link
</label>
              <Input
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowEditModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={formLoading}>
              {formLoading ? "Saving Changes..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* DELETE CONFIRMATION MODAL */}
      <Dialog open={showDeleteModal} onOpenChange={setShowDeleteModal}>
        <DialogHeader>
          <DialogTitle>Delete Application</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete <strong className="text-foreground">{selectedApp?.name}</strong>? Its check history, security results and alerts will be deleted too. This can't be undone.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowDeleteModal(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={formLoading}
          >
            {formLoading ? "Deleting..." : "Permanently Delete"}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Bulk Import Dialog */}
      <BulkImportDialog
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        onSuccess={fetchApps}
      />
    </div>
  );
}
