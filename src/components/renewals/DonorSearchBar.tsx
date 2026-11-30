"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "cn";
import type { EngagementStatusEnum } from "@/types";
import type { BuilderDonor } from "@/types/renewal";

// Soft badges, same colours as the Donors table. (Copied: that table keeps them
// inside its own page file.)
const STATUS_BADGE: Record<EngagementStatusEnum, string> = {
  Uncontacted: "bg-slate-100 text-slate-600 border border-slate-200",
  "Followed-up": "bg-stone-100 text-stone-600 border border-stone-200",
  "Renewal Started": "bg-sky-50/70 text-[#2c5270] border border-[#cbdce9]",
  Recommitted: "bg-emerald-50/60 text-[#2d5f42] border border-[#d0e3d6]",
  "Lapsed Donor": "bg-rose-50/70 text-[#842323] border border-[#f0c4c4]",
};

export function StatusBadge({ status }: { status: EngagementStatusEnum }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        STATUS_BADGE[status],
      )}
    >
      {status}
    </span>
  );
}

type DonorSearchBarProps = {
  donors: BuilderDonor[];
  selectedDonorId: number | null;
  onSelect: (donorId: number) => void;
  onClear?: () => void;
  placeholder?: string;
  inputClassName?: string;
};

export function DonorSearchBar({
  donors,
  selectedDonorId,
  onSelect,
  onClear,
  placeholder = "Search donor by name or campaign...",
  inputClassName = "",
}: DonorSearchBarProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = donors.find((d) => d.id === selectedDonorId);

  // Match the typed text against the donor, the contact person and the campaign.
  const q = query.trim().toLowerCase();
  const filtered = donors.filter(
    (d) =>
      !q ||
      d.donor_name.toLowerCase().includes(q) ||
      d.primary_contact_person.toLowerCase().includes(q) ||
      d.target_campaign.toLowerCase().includes(q),
  );

  // Close on outside click or Escape.
  useEffect(() => {
    function onMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery("");
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && isOpen) {
        setIsOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  function handleSelect(id: number) {
    onSelect(id);
    setIsOpen(false);
    setQuery("");
  }

  function handleClear() {
    setQuery("");
    onClear?.();
    setIsOpen(true);
    inputRef.current?.focus();
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 size-4 shrink-0 text-[#757070]"
        />
        <input
          ref={inputRef}
          id="donor"
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="donor-options"
          autoComplete="off"
          value={query !== "" ? query : (selected?.donor_name ?? "")}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          className={cn(
            "h-10 w-full rounded-md border border-[#e3dfdf] bg-white pr-8 pl-9 text-xs font-medium text-[#1c1a1a] shadow-2xs transition placeholder:text-[#9ca3af] focus:border-[#6b0f0f] focus:ring-1 focus:ring-[#6b0f0f]/20 focus:outline-none",
            inputClassName,
          )}
        />
        {(query || selected) && (
          <button
            type="button"
            onClick={handleClear}
            title="Clear search"
            className="absolute right-2.5 cursor-pointer rounded p-1 text-[#757070] transition hover:text-[#1c1a1a]"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id="donor-options"
          role="listbox"
          className="animate-in fade-in-50 zoom-in-95 absolute top-[calc(100%+4px)] left-0 z-50 w-full overflow-hidden rounded-md border border-[#e3dfdf] bg-white shadow-xl duration-100"
        >
          <div className="max-h-[260px] space-y-0.5 overflow-y-auto p-1">
            {filtered.length > 0 ? (
              filtered.map((d) => {
                const isSelected = d.id === selectedDonorId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(d.id)}
                    className={cn(
                      "group flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-left transition-colors",
                      isSelected
                        ? "bg-[#fbf1f1] text-[#6b0f0f]"
                        : "text-[#1c1a1a] hover:bg-[#fbf1f1] hover:text-[#6b0f0f]",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{d.donor_name}</div>
                      <div className="mt-0.5 truncate text-[11px] font-normal text-[#757070]">
                        {d.target_campaign}
                      </div>
                    </div>
                    <StatusBadge status={d.engagement_status} />
                    {isSelected && <Check className="size-3.5 shrink-0 text-[#6b0f0f]" />}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-4 text-center text-xs text-[#757070]">
                No donors found matching &quot;{query}&quot;
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
