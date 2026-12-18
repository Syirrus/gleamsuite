export function ListSkeleton() {
  return (
    <div className="flex-1 space-y-2 p-6" aria-busy="true" aria-label="Loading files">
      <div className="mb-4 h-9 w-64 animate-pulse rounded-md bg-surface-2" />
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="h-11 animate-pulse rounded-md bg-surface-2" style={{ opacity: 1 - i * 0.08 }} />
      ))}
    </div>
  );
}
