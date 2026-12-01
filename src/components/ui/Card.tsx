import type { HTMLAttributes } from 'react';
import { cn } from './cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
}

export function Card({ padded = true, className, children, ...props }: CardProps) {
  return (
    <div
      className={cn('paisa-card rounded-2xl', padded && 'p-4', className)}
      {...props}
    >
      {children}
    </div>
  );
}
