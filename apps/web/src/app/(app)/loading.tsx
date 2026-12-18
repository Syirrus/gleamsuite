export default function Loading() {
  return (
    <div className="flex-1 space-y-3 p-6" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-56 animate-pulse rounded-md bg-surface-2" />
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-11 animate-pulse rounded-md bg-surface-2" style={{ opacity: 1 - i * 0.1 }} />
      ))}
    </div>
  );
}
