"use server";

import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { validateApplicationUrl } from "@/lib/security/url-validator";
import { githubRepoLink } from "@/lib/github/repo-link";
import { ApplicationRecord } from "@/lib/supabase/types";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";

export interface ActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  limitReached?: boolean;
}

const MAX_APPLICATIONS_PER_USER = 3;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;

/**
 * Retrieves all applications for the authenticated user.
 */
export async function getApplications(): Promise<ActionResult<ApplicationRecord[]>> {
  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: "Pulse isn't connected to its database yet.",
      data: [],
    };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized access.", data: [] };
    }

    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return { success: false, error: error.message, data: [] };
    }

    return { success: true, data: data || [] };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to fetch applications.";
    return { success: false, error: message, data: [] };
  }
}

/**
 * Retrieves a single application by ID for the authenticated user.
 */
export async function getApplicationById(id: string): Promise<ActionResult<ApplicationRecord>> {
  if (!isSupabaseConfigured()) {
    return { success: false, error: "Pulse isn't connected to its database yet." };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized access." };
    }

    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single();

    if (error || !data) {
      return { success: false, error: "Application not found or unauthorized." };
    }

    return { success: true, data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load application.";
    return { success: false, error: message };
  }
}

/**
 * Creates a new application with SSRF validation and a strict 3-application limit.
 */
export async function createApplication(input: {
  name: string;
  url: string;
  description?: string;
  github_repository_url?: string;
}): Promise<ActionResult<ApplicationRecord>> {
  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: "Pulse isn't connected to its database yet.",
    };
  }

  const name = input.name?.trim();
  const rawUrl = input.url?.trim();
  const description = input.description?.trim() || null;
  const typedRepo = input.github_repository_url?.trim() || null;
  const githubRepo = typedRepo ? githubRepoLink(typedRepo) : null;

  if (!name || name.length < 2) {
    return { success: false, error: "Application name must be at least 2 characters." };
  }

  if (name.length > MAX_NAME) {
    return { success: false, error: `The name can be ${MAX_NAME} characters at most.` };
  }
  if (description && description.length > MAX_DESCRIPTION) {
    return { success: false, error: `The description can be ${MAX_DESCRIPTION} characters at most.` };
  }

  // 1. SSRF & URL Security Validation
  const urlValidation = await validateApplicationUrl(rawUrl);
  if (!urlValidation.valid || !urlValidation.normalizedUrl) {
    return {
      success: false,
      error: urlValidation.error || "Invalid or restricted URL.",
    };
  }

  // Optional GitHub repository URL validation
  if (typedRepo && !githubRepo) {
    return { success: false, error: "The GitHub link must start with github.com." };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized. Please sign in." };
    }

    // 2. Server-side check for 3-application limit
    const { count, error: countError } = await supabase
      .from("applications")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    if (countError) {
      return { success: false, error: "Failed to verify application quota." };
    }

    if (count !== null && count >= MAX_APPLICATIONS_PER_USER) {
      return {
        success: false,
        limitReached: true,
        error: `Account limit reached: A maximum of ${MAX_APPLICATIONS_PER_USER} applications are allowed.`,
      };
    }

    // 3. Database insert (protected additionally by database trigger)
    const { data, error } = await supabase
      .from("applications")
      .insert({
        user_id: user.id,
        name,
        url: urlValidation.normalizedUrl,
        description,
        github_repository_url: githubRepo,
        monitoring_enabled: true,
      })
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/applications");

    return { success: true, data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to create application.";
    return { success: false, error: message };
  }
}

/**
 * Updates an existing application owned by the user.
 */
export async function updateApplication(
  id: string,
  input: {
    name?: string;
    url?: string;
    description?: string | null;
    github_repository_url?: string | null;
    monitoring_enabled?: boolean;
  }
): Promise<ActionResult<ApplicationRecord>> {
  if (!isSupabaseConfigured()) {
    return { success: false, error: "Pulse isn't connected to its database yet." };
  }

  const updatePayload: Partial<ApplicationRecord> = {
    updated_at: new Date().toISOString(),
  };

  if (input.name !== undefined) {
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      return { success: false, error: "Application name must be at least 2 characters." };
    }
    if (trimmedName.length > MAX_NAME) {
      return { success: false, error: `The name can be ${MAX_NAME} characters at most.` };
    }
    updatePayload.name = trimmedName;
  }

  if (input.url !== undefined) {
    const urlValidation = await validateApplicationUrl(input.url);
    if (!urlValidation.valid || !urlValidation.normalizedUrl) {
      return { success: false, error: urlValidation.error || "Invalid or restricted URL." };
    }
    updatePayload.url = urlValidation.normalizedUrl;
  }

  if (input.description !== undefined) {
    if (input.description && input.description.trim().length > MAX_DESCRIPTION) {
      return { success: false, error: `The description can be ${MAX_DESCRIPTION} characters at most.` };
    }
    updatePayload.description = input.description ? input.description.trim() : null;
  }

  if (input.github_repository_url !== undefined) {
    if (input.github_repository_url) {
      const link = githubRepoLink(input.github_repository_url);
      if (!link) return { success: false, error: "The GitHub link must start with github.com." };
      updatePayload.github_repository_url = link;
    } else {
      updatePayload.github_repository_url = null;
    }
  }

  if (input.monitoring_enabled !== undefined) {
    updatePayload.monitoring_enabled = Boolean(input.monitoring_enabled);
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized." };
    }

    // Deep Scan verification proves control of one hostname. If the URL moves to a
    // different host, reset it first, so a verified app can't be pointed at someone else's site.
    if (updatePayload.url) {
      const { data: current } = await supabase
        .from("applications")
        .select("url")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!current) {
        return { success: false, error: "Application not found." };
      }
      if (hostnameOf(current.url) !== hostnameOf(updatePayload.url)) {
        const { error: resetError } = await createAdminClient()
          .from("domain_verifications")
          .update({ verified_at: null, expires_at: null, method: null })
          .eq("application_id", id)
          .eq("user_id", user.id);
        if (resetError) {
          return { success: false, error: "Could not reset domain verification. URL not changed." };
        }
      }
    }

    const { data, error } = await supabase
      .from("applications")
      .update(updatePayload)
      .eq("id", id)
      .eq("user_id", user.id)
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/applications");
    revalidatePath(`/dashboard/applications/${id}`);

    return { success: true, data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to update application.";
    return { success: false, error: message };
  }
}

/**
 * Deletes an application owned by the user.
 */
export async function deleteApplication(id: string): Promise<ActionResult> {
  if (!isSupabaseConfigured()) {
    return { success: false, error: "Pulse isn't connected to its database yet." };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized." };
    }

    const { error } = await supabase
      .from("applications")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/applications");

    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to delete application.";
    return { success: false, error: message };
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}
