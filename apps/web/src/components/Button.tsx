import Link from 'next/link';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

function classes(variant: ButtonVariant, inline: boolean, extra?: string): string {
  return [styles.button, styles[variant], inline ? styles.inline : undefined, extra]
    .filter(Boolean)
    .join(' ');
}

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  /** Shrinks to its content instead of filling the row. */
  inline?: boolean;
  /** Shows that an action is running (also disables the button). */
  busy?: boolean;
}

export function Button({
  variant = 'primary',
  inline = false,
  busy = false,
  type = 'button',
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={classes(variant, inline, className)}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
    >
      {children}
    </button>
  );
}

export interface LinkButtonProps {
  href: string;
  variant?: ButtonVariant;
  inline?: boolean;
  children: ReactNode;
}

/** A link that looks like a button (navigation, not an action). */
export function LinkButton({
  href,
  variant = 'primary',
  inline = false,
  children,
}: LinkButtonProps) {
  return (
    <Link href={href} className={classes(variant, inline)}>
      {children}
    </Link>
  );
}
