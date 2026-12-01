export function PageLoader() {
  return (
    <div
      className="flex flex-col gap-4 py-6"
      role="status"
      aria-label="Loading view"
    >
      <div className="h-32 w-full rounded-2xl bg-surface-muted animate-pulse" />
      <div className="grid grid-cols-2 gap-3">
        <div className="h-20 rounded-2xl bg-surface-muted animate-pulse" />
        <div className="h-20 rounded-2xl bg-surface-muted animate-pulse" />
      </div>
      <div className="h-44 w-full rounded-2xl bg-surface-muted animate-pulse" />
    </div>
  );
}
