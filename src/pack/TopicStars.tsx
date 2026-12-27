import { Star } from 'lucide-react';
import { cn } from '@/lib/cn';
import { TOPIC_MAX_STARS } from '@/lib/topics';

/** A topic's stars: three outlines, the earned ones filled. */
export function TopicStars({
  stars,
  size = 'sm',
  className,
}: {
  stars: number;
  size?: 'sm' | 'lg';
  className?: string;
}) {
  const dim = size === 'lg' ? 'h-9 w-9' : 'h-4 w-4';
  return (
    <span
      className={cn('inline-flex items-center gap-0.5', className)}
      role="img"
      aria-label={`${stars} of ${TOPIC_MAX_STARS} stars`}
      data-stars={stars}
    >
      {Array.from({ length: TOPIC_MAX_STARS }, (_, i) => (
        <Star
          key={i}
          aria-hidden
          className={cn(
            dim,
            i < stars ? 'fill-warn-500 text-warn-500' : 'fill-transparent text-ink-300',
          )}
        />
      ))}
    </span>
  );
}
