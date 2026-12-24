import type { ComponentProps } from 'react';

const styles = {
  primary: 'bg-brand text-white hover:bg-brand-strong',
  secondary: 'border border-line bg-surface text-ink hover:bg-paper',
};

export function Button({
  variant = 'primary',
  busy = false,
  className = '',
  disabled,
  children,
  ...props
}: ComponentProps<'button'> & { variant?: keyof typeof styles; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`min-h-11 rounded-md px-4 text-sm font-semibold disabled:opacity-60 ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}
