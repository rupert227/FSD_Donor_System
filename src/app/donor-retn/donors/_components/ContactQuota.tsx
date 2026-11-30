"use client";

import { useEffect, useState } from "react";
import { cn } from "cn";

import { type ContactQuota as Quota, getContactQuota } from "@/lib/donors/contact-quota";

type Period = "today" | "week";

/**
 * "84 / 126" contacts counter with a progress bar and a Today / This week switch
 * (Figma Prototype V2, Donor Retention donor list, "Contact quota"). The quota
 * belongs to the retention team, so it counts the whole team's outreach.
 */
export function ContactQuota() {
  const [quota, setQuota] = useState<Quota | null>(null);
  const [period, setPeriod] = useState<Period>("today");

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getContactQuota().then((q) => {
        if (!cancelled && q) setQuota(q);
      });
    load();
    // Keep it current while the page stays open, and when the tab comes back
    const timer = setInterval(load, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const done = quota ? (period === "today" ? quota.today : quota.week) : 0;
  const target = quota ? (period === "today" ? quota.dailyTarget : quota.weeklyTarget) : 0;
  const met = quota !== null && done >= target;
  const pct = target > 0 ? Math.min(100, (done / target) * 100) : 0;

  return (
    <div className="flex h-9 items-center gap-4 rounded-button border border-border-soft bg-white pr-1 pl-3.5 shadow-soft">
      <div
        className="flex w-[260px] flex-col gap-1"
        title="Every outreach entry logged on a donor counts, whether or not the donor replied."
      >
        <div className="flex items-baseline gap-2 whitespace-nowrap">
          <span className="text-[0.75rem] font-medium text-text-secondary">
            {period === "today" ? "Team contacts today" : "Team contacts this week"}
          </span>
          {quota ? (
            <>
              <span className="text-[0.8125rem] font-semibold text-text-primary tabular-nums">
                {done} / {target}
              </span>
              <span
                className={cn(
                  "text-[0.6875rem]",
                  met ? "font-medium text-text-numeric-positive" : "text-text-secondary",
                )}
              >
                {met ? "Quota met" : `${target - done} to go`}
              </span>
            </>
          ) : (
            <span className="h-3 w-16 animate-pulse rounded bg-gray-200/80" />
          )}
        </div>
        <div
          className="h-1 w-full overflow-hidden rounded-full bg-surface-soft-hover"
          role="progressbar"
          aria-label={period === "today" ? "Contacts today" : "Contacts this week"}
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={done}
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500",
              met ? "bg-text-numeric-positive" : "bg-graph-bar-primary",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="flex items-center rounded-[6px] border border-border-soft p-0.5">
        {(
          [
            ["today", "Today"],
            ["week", "This week"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setPeriod(key)}
            aria-pressed={period === key}
            className={cn(
              "cursor-pointer rounded-[4px] px-2.5 py-0.5 text-[0.75rem] font-medium whitespace-nowrap transition-colors",
              period === key
                ? "bg-surface-soft-hover text-text-primary"
                : "text-text-secondary hover:text-text-primary",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
