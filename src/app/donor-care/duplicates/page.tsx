"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  GitMerge,
  Info,
  RefreshCw,
} from "lucide-react";
import { cn } from "cn";

import { AppShell } from "@/components/AppShell";
import { getNavbarPreset, moduleName } from "@/app/donor-care/struct";
import { useDocumentTitle } from "@/components/Navbar";
import { useUserRole } from "@/lib/use-user-role";
import { showToast } from "@/lib/toast";
import {
  type DuplicateField,
  type DuplicatePair,
  type DuplicateProfile,
  type MergeRecord,
  dismissDuplicatePair,
  getDuplicates,
  mergeDonors,
} from "@/lib/donors/duplicates";

const pageName = "Duplicates";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const peso = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatDate(value: string) {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const FIELDS: {
  key: DuplicateField;
  label: string;
  value: (p: DuplicateProfile) => string;
  mono?: boolean;
}[] = [
  { key: "org", label: "Organization name", value: (p) => p.org },
  { key: "contact", label: "Contact person", value: (p) => p.contact },
  { key: "email", label: "Email", value: (p) => p.email },
  { key: "mobile", label: "Mobile", value: (p) => p.mobile },
  { key: "address", label: "Delivery address", value: (p) => p.address },
  { key: "tin", label: "Tax ID (TIN)", value: (p) => p.tin || "—", mono: true },
  {
    key: "transactions",
    label: "Transactions",
    value: (p) => `${p.txCount} · ${peso.format(p.txTotal)}`,
  },
  {
    key: "updated",
    label: "Last updated",
    value: (p) => formatDate(p.updated),
  },
];

const FIELD_NAMES: Partial<Record<DuplicateField, string>> = {
  org: "name",
  contact: "contact",
  email: "email",
  mobile: "mobile",
  address: "address",
  tin: "TIN",
};

// "Same email + Similar name. Mobile and address differ."
function pairSummary(pair: DuplicatePair) {
  const same = pair.reasons.join(" + ");
  const differ = pair.differs
    .map((f) => FIELD_NAMES[f])
    .filter((f): f is string => Boolean(f) && f !== "name");
  if (differ.length === 0) return `${same}.`;
  const list =
    differ.length === 1
      ? differ[0]
      : `${differ.slice(0, -1).join(", ")} and ${differ[differ.length - 1]}`;
  const text = `${list} ${differ.length === 1 ? "differs" : "differ"}`;
  return `${same}. ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

// Pulls the merged profile's name and the moved count out of the merge note
function describeMerge(h: MergeRecord) {
  const m = h.notes.match(/^Merged duplicate profile "(.+)" \(#\d+\) into this profile\. Moved (\d+) transaction/);
  return {
    mergedName: m?.[1] ?? "a duplicate profile",
    moved: m ? Number(m[2]) : null,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function DuplicatesPage() {
  useDocumentTitle(`${moduleName} - ${pageName}`);
  const navbarPreset = getNavbarPreset(2);
  const { canWriteModule, isLoading: roleLoading } = useUserRole();
  const canResolve = !roleLoading && canWriteModule("donor-care");

  const [pairs, setPairs] = useState<DuplicatePair[]>([]);
  const [totalDonors, setTotalDonors] = useState(0);
  const [mergedThisYear, setMergedThisYear] = useState(0);
  const [history, setHistory] = useState<MergeRecord[]>([]);
  const [scannedAt, setScannedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showMergeConfirm, setShowMergeConfirm] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [index, setIndex] = useState(0);
  const [master, setMaster] = useState<"A" | "B">("A");

  // Puts a scan result on screen; returns the data, or null on failure
  const apply = useCallback((res: Awaited<ReturnType<typeof getDuplicates>>) => {
    if (!res.ok) {
      setLoadError(res.error);
      return null;
    }
    setLoadError("");
    setPairs(res.data.pairs);
    setTotalDonors(res.data.totalDonors);
    setMergedThisYear(res.data.mergedThisYear);
    setHistory(res.data.history);
    setScannedAt(res.data.scannedAt);
    setIndex((i) => Math.min(i, Math.max(0, res.data.pairs.length - 1)));
    setMaster("A");
    return res.data;
  }, []);

  const load = useCallback(async () => apply(await getDuplicates()), [apply]);

  useEffect(() => {
    getDuplicates().then((res) => {
      apply(res);
      setLoading(false);
    });
  }, [apply]);

  const pair = pairs[index];
  const flaggedProfiles = new Set(pairs.flatMap((p) => [p.a.id, p.b.id])).size;
  const score =
    totalDonors > 0
      ? ((1 - flaggedProfiles / totalDonors) * 100).toFixed(1)
      : "100.0";

  function go(to: number) {
    setIndex(to);
    setMaster("A");
  }

  async function runScan() {
    setScanning(true);
    const before = pairs.length;
    const data = await load();
    setScanning(false);
    if (data) {
      const diff = data.pairs.length - before;
      showToast({
        title: "Scan finished",
        message:
          diff > 0
            ? `${diff} new pair${diff === 1 ? "" : "s"} found.`
            : data.pairs.length > 0
              ? "No new pairs found."
              : "No possible duplicates found.",
        type: "info",
      });
    }
  }

  function mergePair() {
    if (!pair) return;
    setShowMergeConfirm(true);
  }

  async function confirmMergePair() {
    if (!keepProfile || !discardProfile) return;
    setBusy(true);
    const res = await mergeDonors(keepProfile.id, discardProfile.id);
    if (!res.ok) {
      setBusy(false);
      showToast({ title: "Merge failed", message: res.error, type: "error" });
      return;
    }
    await load();
    setShowMergeConfirm(false);
    setBusy(false);
    showToast({
      title: "Profiles merged",
      message: `${discardProfile.org} was merged into ${keepProfile.org}. ${res.data} transaction${res.data === 1 ? "" : "s"} moved.`,
      type: "success",
    });
  }

  // "Keep separate" dismisses the pair so it is not flagged again
  async function keepSeparate() {
    if (!pair) return;
    setBusy(true);
    const res = await dismissDuplicatePair(pair.a.id, pair.b.id);
    if (!res.ok) {
      setBusy(false);
      showToast({ title: "Could not update", message: res.error, type: "error" });
      return;
    }
    await load();
    setBusy(false);
    showToast({
      title: "Kept separate",
      message: `${pair.a.org} and ${pair.b.org} will not be flagged again.`,
      type: "success",
    });
  }

  const keepProfile = pair ? (master === "A" ? pair.a : pair.b) : null;
  const discardProfile = pair ? (master === "A" ? pair.b : pair.a) : null;

  return (
    <AppShell navbarPreset={navbarPreset}>
      <div className="space-y-4">
        {/* Title row */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-gray-100 text-gray-500">
              <GitMerge className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <p className="text-[0.5625rem] leading-3 text-text-secondary">Data quality</p>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h1 className="text-base leading-5 font-semibold text-text-primary">
                  Possible duplicates
                </h1>
                <p className="text-[0.5625rem] leading-3 text-text-secondary">
                  {scannedAt ? `Last scan ${formatDateTime(scannedAt)}` : "Scanning..."}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={runScan}
            disabled={scanning || loading || busy}
            className="flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-button border border-button-stroke bg-white px-2 text-[0.625rem] font-medium text-text-primary hover:bg-surface-soft-hover disabled:cursor-default disabled:opacity-60"
          >
            <RefreshCw
              className={cn("h-3 w-3", (scanning || loading) && "animate-spin")}
            />
            {scanning ? "Scanning..." : "Run scan now"}
          </button>
        </div>

        {/* Summary cards */}
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
          style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}
        >
          {[
            {
              label: "Pairs to review",
              value: loading ? "—" : String(pairs.length),
              note: "Flagged by the last scan",
            },
            {
              label: "Merged this year",
              value: loading ? "—" : String(mergedThisYear),
              note: "Profiles combined into one",
            },
            {
              label: "Data quality score",
              value: loading ? "—" : `${score}%`,
              note: "Donor profiles with no open flags",
            },
          ].map((c) => (
            <div
              key={c.label}
              className="min-w-0 rounded-[10px] border border-border-soft bg-white px-5 py-4 shadow-soft"
            >
              <p className="text-xs text-text-secondary">{c.label}</p>
              <p className="mt-1 text-3xl font-semibold text-text-primary">
                {c.value}
              </p>
              <p className="mt-1 text-xs text-text-muted">{c.note}</p>
            </div>
          ))}
        </div>

        {/* Pair review */}
        <div className="rounded-[10px] border border-border-soft bg-white shadow-soft">
          {loading ? (
            <div className="px-6 py-20 text-center text-sm text-text-secondary">
              Scanning donor profiles...
            </div>
          ) : loadError ? (
            <div className="px-6 py-20 text-center">
              <p className="text-sm font-medium text-text-primary">
                Could not run the scan
              </p>
              <p className="mt-1 text-xs text-text-secondary">{loadError}</p>
            </div>
          ) : !pair ? (
            <div className="px-6 py-20 text-center">
              <p className="text-sm font-medium text-text-primary">
                No pairs to review
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                New possible duplicates will appear here when a scan finds them.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-sm font-semibold text-text-primary">
                    Pair {index + 1} of {pairs.length}
                  </h2>
                  <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#e8ddcb] bg-amber-50/60 px-2 py-0.5 text-[11px] font-medium text-[#7a5e2c]">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    {pair.score}% match
                  </span>
                  <span className="text-xs text-text-secondary">
                    {pairSummary(pair)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => go(index - 1)}
                    disabled={index <= 0 || busy}
                    className="flex h-8 cursor-pointer items-center gap-1.5 rounded-button border border-border-strong bg-white px-3 text-[13px] font-medium text-text-primary hover:bg-surface-soft-hover disabled:cursor-default disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => go(index + 1)}
                    disabled={index >= pairs.length - 1 || busy}
                    className="flex h-8 cursor-pointer items-center gap-1.5 rounded-button border border-border-strong bg-white px-3 text-[13px] font-medium text-text-primary hover:bg-surface-soft-hover disabled:cursor-default disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full table-fixed text-left text-[13px]">
                  <colgroup>
                    <col className="w-[22%]" />
                    <col className="w-[39%]" />
                    <col className="w-[39%]" />
                  </colgroup>
                  <thead className="bg-surface-soft text-text-secondary">
                    <tr className="border-y border-border-soft">
                      <th className="px-5 py-2.5 text-xs font-medium">Field</th>
                      {(["A", "B"] as const).map((side) => {
                        const isMaster = master === side;
                        return (
                          <th
                            key={side}
                            className="px-3 py-2 text-xs font-medium"
                          >
                            <button
                              type="button"
                              onClick={() => setMaster(side)}
                              disabled={!canResolve || busy}
                              aria-pressed={isMaster}
                              className={cn(
                                "flex cursor-pointer items-center gap-2 rounded-button px-2.5 py-1 text-left disabled:cursor-default",
                                isMaster
                                  ? "bg-brand-100 font-semibold text-brand-primary"
                                  : "text-text-secondary hover:bg-surface-soft-hover",
                              )}
                            >
                              {isMaster
                                ? `Profile ${side} · keep as master`
                                : `Profile ${side}`}
                              {isMaster && <Check className="h-3.5 w-3.5" />}
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {FIELDS.map((f) => {
                      const differs = pair.differs.includes(f.key);
                      const cell = (p: DuplicateProfile, showTag: boolean) => (
                        <td
                          className={cn(
                            "px-5 py-3 text-text-primary",
                            differs && "bg-amber-50/70",
                            f.mono && "font-mono text-[12px]",
                          )}
                        >
                          <span className="inline-flex flex-wrap items-center gap-2">
                            {f.value(p)}
                            {differs && showTag && (
                              <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#e8ddcb] bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#7a5e2c]">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                Differs
                              </span>
                            )}
                          </span>
                        </td>
                      );
                      return (
                        <tr key={f.key} className="border-b border-border-soft">
                          <td className="px-5 py-3 text-xs text-text-secondary">
                            {f.label}
                          </td>
                          {cell(pair.a, true)}
                          {cell(pair.b, false)}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between gap-4 bg-surface-soft px-5 py-3">
                <p className="text-xs text-text-secondary">
                  {canResolve ? (
                    <>
                      Merging moves Profile {master === "A" ? "B" : "A"}&apos;s{" "}
                      {discardProfile?.txCount ?? 0} transaction
                      {discardProfile?.txCount === 1 ? "" : "s"}, renewals,
                      certificates and outreach notes to Profile {master}, keeps
                      Profile {master}&apos;s details, then deletes the duplicate.
                    </>
                  ) : (
                    "Only Donor Care Officers and the System Administrator can merge or dismiss pairs."
                  )}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={keepSeparate}
                    disabled={!canResolve || busy}
                    className="h-9 cursor-pointer rounded-button border border-button-stroke bg-white px-3 text-[13px] font-medium text-text-primary hover:bg-surface-soft-hover disabled:cursor-default disabled:opacity-50"
                  >
                    Keep separate
                  </button>
                  <button
                    type="button"
                    onClick={mergePair}
                    disabled={!canResolve || busy || !keepProfile}
                    className="flex h-9 cursor-pointer items-center gap-2 rounded-button bg-brand-primary px-4 text-[13px] font-semibold text-white hover:opacity-90 disabled:cursor-default disabled:opacity-50"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    {busy ? "Working..." : `Merge into Profile ${master}`}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Merge history, so merges can be audited */}
        {history.length > 0 && (
          <div className="rounded-[10px] border border-border-soft bg-white px-5 py-4 shadow-soft">
            <h2 className="text-sm font-semibold text-text-primary">
              Merge history
            </h2>
            <ul className="mt-2 divide-y divide-border-soft text-xs text-text-secondary">
              {history.map((h) => {
                const { mergedName, moved } = describeMerge(h);
                return (
                  <li key={h.id} className="py-2">
                    {formatDate(h.mergedAt)} · Merged{" "}
                    <span className="font-medium text-text-primary">
                      {mergedName}
                    </span>{" "}
                    into{" "}
                    <span className="font-medium text-text-primary">
                      {h.keepName}
                    </span>
                    {moved !== null && (
                      <>
                        , moved {moved} transaction{moved === 1 ? "" : "s"}
                      </>
                    )}
                    {h.author && <> · by {h.author}</>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* How pairs are matched */}
        <div className="flex items-start gap-2 rounded-[8px] border border-border-soft bg-surface-soft px-4 py-3 text-xs text-text-secondary">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
          <span>
            A pair is flagged when two profiles share an email, mobile number or
            TIN and score 60% or more. Same email +50, same mobile +40, same TIN
            +40, same or similar name +35/+25, similar contact person +10,
            similar address +10. Names ignore titles and suffixes such as
            &quot;Inc.&quot;, &quot;Corp.&quot; and &quot;Dr.&quot;
          </span>
        </div>
      </div>

      {showMergeConfirm && keepProfile && discardProfile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="merge-confirm-title"
          aria-describedby="merge-confirm-description"
          onClick={() => !busy && setShowMergeConfirm(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) setShowMergeConfirm(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
        >
          <div
            className="w-full max-w-md space-y-4 rounded-xl border border-border-soft bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 text-red-700">
                <GitMerge className="h-4 w-4" />
              </div>
              <div>
                <h2
                  id="merge-confirm-title"
                  className="text-sm font-semibold text-text-primary"
                >
                  Confirm donor merge
                </h2>
                <p
                  id="merge-confirm-description"
                  className="mt-1 text-[13px] leading-relaxed text-text-secondary"
                >
                  Merge <strong>{discardProfile.org}</strong> into{" "}
                  <strong>{keepProfile.org}</strong>? Its{" "}
                  {discardProfile.txCount} transaction
                  {discardProfile.txCount === 1 ? "" : "s"}, renewals,
                  certificates, and outreach notes will move to the kept profile.
                  The duplicate profile will then be deleted. This cannot be
                  undone.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setShowMergeConfirm(false)}
                disabled={busy}
                className="rounded-button border border-border-strong bg-white px-3 py-1.5 text-[13px] font-medium text-text-primary hover:bg-surface-soft-hover disabled:cursor-default disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmMergePair}
                disabled={busy}
                className="flex items-center gap-2 rounded-button bg-brand-primary px-3.5 py-1.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:cursor-default disabled:opacity-60"
              >
                <GitMerge className="h-3.5 w-3.5" />
                {busy ? "Merging..." : `Merge into Profile ${master}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
