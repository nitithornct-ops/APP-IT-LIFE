import { cn } from '../../utils/cn';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse motion-reduce:animate-none rounded-life bg-gradient-to-r from-surface-muted via-surface-header to-surface-muted bg-[length:200%_100%]',
        className,
      )}
    />
  );
}
