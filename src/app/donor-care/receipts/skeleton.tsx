// Shown while the page loads the transactions. Same two-card layout as the builder.
export default function ReceiptsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
      <div className="border-border-soft bg-surface-white space-y-4 rounded-lg border p-5">
        <div className="h-9 w-full animate-pulse rounded-md bg-gray-100" />
        <div className="grid grid-cols-[minmax(0,1fr)_148px] gap-3">
          <div className="h-9 animate-pulse rounded-md bg-gray-100" />
          <div className="h-9 animate-pulse rounded-md bg-gray-100" />
        </div>
        <div className="h-24 animate-pulse rounded-md bg-gray-100" />
      </div>
      <div className="border-border-soft bg-surface-white h-[640px] animate-pulse rounded-lg border" />
    </div>
  );
}
