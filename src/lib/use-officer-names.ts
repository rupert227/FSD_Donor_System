"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { UserRole } from "@/lib/access";

type OfficerRole = Extract<UserRole, "Conversion Officer" | "Retention Officer">;

/**
 * Names of the active officers with this role, for the "assigned officer"
 * dropdowns. Records must be assigned to a real officer: the name is how the
 * database finds who to notify about the record.
 */
export function useOfficerNames(role: OfficerRole): string[] {
  const [names, setNames] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("user_accounts")
      .select("officer_profiles ( full_name )")
      .eq("user_role", role)
      .eq("account_status", "Active")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Could not load officers:", error.message);
          return;
        }
        const list = (data ?? [])
          .flatMap((row) => {
            const p = row.officer_profiles as
              | { full_name: string | null }
              | { full_name: string | null }[]
              | null;
            return Array.isArray(p) ? p : p ? [p] : [];
          })
          .map((p) => p.full_name?.trim())
          .filter((n): n is string => Boolean(n))
          .sort((a, b) => a.localeCompare(b));
        setNames(list);
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  return names;
}
