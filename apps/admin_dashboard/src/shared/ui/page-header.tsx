export function PageHeader({
  title,
  description,
  actions,
}: Readonly<{ title: string; description?: string; actions?: React.ReactNode }>) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-muted">{description}</p>}
      </div>
      {actions}
    </header>
  );
}
