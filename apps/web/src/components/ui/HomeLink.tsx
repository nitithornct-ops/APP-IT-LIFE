import type { ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';

export function HomeLink({ className, children }: { className: string; children: ReactNode }) {
  return useInRouterContext()
    ? <Link to="/" className={className}>{children}</Link>
    : <a href="/" className={className}>{children}</a>;
}
