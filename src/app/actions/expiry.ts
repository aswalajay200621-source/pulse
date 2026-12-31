"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { computeExpiryStatus } from "@/lib/expiry/checker";
import { refreshAppExpiries, remindIfClose } from "@/lib/expiry/auto";
import type {
  ApplicationRecord,
  ExpiryCategory,
  ExpiryItemRecord,
} from "@/lib/supabase/types";

function checkReminder(input: { name: string; expiry_date: string; description?: string }): string | null {
  if (!input.name?.trim()) return "Enter a name.";
  if (input.name.length > 120) return "The name can be 120 characters at most.";
  if ((input.description?.length ?? 0) > 1000) return "The note can be 1,000 characters at most.";
  const year = new Date(input.expiry_date || "").getUTCFullYear();
  if (!(year >= 2000 && year <= 2200)) return "Enter a real date.";
  return null;
}

export async function getExpiryOverviewData(): Promise<{
  items?: ExpiryItemRecord[];
  applications?: ApplicationRecord[];
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { error: "Unauthorized" };
  }

  const [itemsRes, appsRes] = await Promise.all([
    supabase
      .from("expiry_items")
      .select("*")
      .eq("user_id", user.id)
      .order("days_remaining", { ascending: true, nullsFirst: false }),
    supabase
      .from("applications")
      .select("*")
      .eq("user_id", user.id)
      .order("name", { ascending: true }),
  ]);

  if (itemsRes.error) return { error: itemsRes.error.message };
  if (appsRes.error) return { error: appsRes.error.message };

  return {
    items: (itemsRes.data || []) as ExpiryItemRecord[],
    applications: (appsRes.data || []) as ApplicationRecord[],
  };
}

export async function createCredentialReminder(input: {
  name: string;
  category: ExpiryCategory;
  application_id: string | null;
  expiry_date: string;
  description?: string;
}): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) return { error: "Unauthorized" };

  const invalid = checkReminder(input);
  if (invalid) return { error: invalid };

  const expiryIso = new Date(input.expiry_date).toISOString();
  const { status, daysRemaining } = computeExpiryStatus(expiryIso);

  const { data: inserted, error } = await supabase
    .from("expiry_items")
    .insert({
      user_id: user.id,
      application_id: input.application_id || null,
      category: input.category,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      expiry_date: expiryIso,
      status,
      days_remaining: daysRemaining,
      source: "manual",
      last_checked_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) return { error: error.message };

  if (inserted) {
    await remindNow(inserted as ExpiryItemRecord);
  }

  revalidatePath("/dashboard/expiry");
  return { success: true };
}

export async function updateCredentialReminder(
  id: string,
  input: {
    name: string;
    category: ExpiryCategory;
    application_id: string | null;
    expiry_date: string;
    description?: string;
  }
): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) return { error: "Unauthorized" };

  const invalid = checkReminder(input);
  if (invalid) return { error: invalid };

  const expiryIso = new Date(input.expiry_date).toISOString();
  const { status, daysRemaining } = computeExpiryStatus(expiryIso);

  const { data: updated, error } = await supabase
    .from("expiry_items")
    .update({
      name: input.name.trim(),
      category: input.category,
      application_id: input.application_id || null,
      description: input.description?.trim() || null,
      expiry_date: expiryIso,
      status,
      days_remaining: daysRemaining,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id)
    .select()
    .single();

  if (error) return { error: error.message };

  if (updated) {
    await remindNow(updated as ExpiryItemRecord);
  }

  revalidatePath("/dashboard/expiry");
  return { success: true };
}

export async function deleteExpiryItem(id: string): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("expiry_items")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: error.message };

  revalidatePath("/dashboard/expiry");
  return { success: true };
}

export async function scanApplicationExpiries(): Promise<{
  scannedCount?: number;
  error?: string;
  /** Checked too often: the error says when to try again. */
  limited?: boolean;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) return { error: "Unauthorized" };
  if (!(await checkPublicRateLimit("check-dates", user.id, 10, 10 * 60_000))) {
    return { limited: true, error: "You checked a lot just now. Wait 10 minutes and try again. Pulse also checks these dates by itself every day." };
  }

  const { data: apps, error: appsError } = await supabase
    .from("applications")
    .select("*")
    .eq("user_id", user.id);

  if (appsError) return { error: appsError.message };

  const applications = (apps || []) as ApplicationRecord[];
  const admin = createAdminClient();
  await Promise.all(applications.map((app) => refreshAppExpiries(admin, app)));

  revalidatePath("/dashboard/expiry");
  return { scannedCount: applications.length };
}

/** The item was just saved by its owner, so it is safe to use the admin client here. */
async function remindNow(item: ExpiryItemRecord) {
  const admin = createAdminClient();
  const { data: app } = item.application_id
    ? await admin.from("applications").select("name, url").eq("id", item.application_id).eq("user_id", item.user_id).maybeSingle()
    : { data: null };
  await remindIfClose(admin, app ? item : { ...item, application_id: null }, app);
}

