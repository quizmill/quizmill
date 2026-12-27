import { BackLink } from '@/pack/RunnerPanels';

/**
 * What a page shows before it can show itself.
 *
 * A route that reads the URL or the device on the client prerenders to
 * whatever its fallback is, and that HTML is all a learner sees until
 * every script has loaded and run — seconds on a phone with a large pack.
 * An empty fallback is a blank screen that looks broken; this is a way
 * back and the outline of a page, so a tap visibly lands somewhere.
 */
export function PageSkeleton({
  backHref = '/',
  backLabel = 'Home',
}: {
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <main className="flex flex-col gap-6" data-testid="page-loading" aria-busy="true">
      <BackLink href={backHref} label={backLabel} />
      <p className="sr-only" role="status">
        Loading…
      </p>
      <div className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none" aria-hidden>
        <div className="h-8 w-1/2 rounded-lg bg-ink-100" />
        <div className="h-40 rounded-2xl bg-ink-100" />
        <div className="flex flex-col gap-3">
          <div className="h-16 rounded-2xl bg-ink-100" />
          <div className="h-16 rounded-2xl bg-ink-100" />
          <div className="h-16 rounded-2xl bg-ink-100" />
        </div>
      </div>
    </main>
  );
}
