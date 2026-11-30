"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "cn";
import { formatPeso } from "@/lib/letter";
import { matchesTransactionQuery } from "@/lib/thank-you-data";
import type { BuilderTransaction } from "@/types/thank-you";

type TransactionPickerProps = {
  // Dispatch Preparation transactions only (the page filters them).
  transactions: BuilderTransaction[];
  selectedId: number | null;
  onSelect: (transactionId: number) => void;
  onClear?: () => void;
  inputClassName?: string;
};

// A search box with a dropdown of the transactions waiting for their thank-you letter.
// Same behaviour as the renewal builder's donor search.
export function TransactionPicker({
  transactions,
  selectedId,
  onSelect,
  onClear,
  inputClassName = "",
}: TransactionPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = transactions.find((t) => t.id === selectedId);
  const filtered = transactions.filter((t) => matchesTransactionQuery(t, query));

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
          id="transaction"
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="transaction-options"
          autoComplete="off"
          value={query !== "" ? query : selected ? `${selected.donor_name} · ${selected.official_receipt_no}` : ""}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="Search by donor, OR no. or campaign..."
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
          id="transaction-options"
          role="listbox"
          className="animate-in fade-in-50 zoom-in-95 absolute top-[calc(100%+4px)] left-0 z-50 w-full overflow-hidden rounded-md border border-[#e3dfdf] bg-white shadow-xl duration-100"
        >
          <div className="max-h-[260px] space-y-0.5 overflow-y-auto p-1">
            {filtered.length > 0 ? (
              filtered.map((t) => {
                const isSelected = t.id === selectedId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(t.id)}
                    className={cn(
                      "group flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-left transition-colors",
                      isSelected
                        ? "bg-[#fbf1f1] text-[#6b0f0f]"
                        : "text-[#1c1a1a] hover:bg-[#fbf1f1] hover:text-[#6b0f0f]",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{t.donor_name}</div>
                      <div className="mt-0.5 truncate text-[11px] font-normal text-[#757070]">
                        {t.official_receipt_no} · {t.campaign_name}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium whitespace-nowrap">
                      {formatPeso(t.amount_collected)}
                    </span>
                    {isSelected && <Check className="size-3.5 shrink-0 text-[#6b0f0f]" />}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-4 text-center text-xs text-[#757070]">
                No transactions found matching &quot;{query}&quot;
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
