export default function DashboardLoading() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="h-8 w-48 rounded bg-muted/50" />
      {["h-32", "h-44", "h-64"].map((h) => (
        <div key={h} className={`rounded-xl border border-border/70 bg-card ${h}`} />
      ))}
    </div>
  );
}
