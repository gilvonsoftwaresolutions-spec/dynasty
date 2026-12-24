/** The frame of one sign-in step. */
export function AuthCard({
  title,
  intro,
  error,
  onSubmit,
  children,
}: Readonly<{
  title: string;
  intro: string;
  error: string | null;
  onSubmit: () => void;
  children: React.ReactNode;
}>) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-1 text-muted">{intro}</p>
      {error && (
        <p role="alert" className="mt-4 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <form
        noValidate
        className="mt-6 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
      </form>
    </div>
  );
}
