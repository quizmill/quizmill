'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Check, ExternalLink, Lock, Play, PlayCircle, Target } from 'lucide-react';
import { McqMarkdown } from '@/components/McqMarkdown';
import { Button, buttonStyles } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { sealedStopHint, storyParagraphs } from '@/lib/journeys';
import { nextStarHint, youtubeVideoId, type TopicProgress } from '@/lib/topics';
import { useStorageData } from '@/lib/useStorage';
import { useMounted } from '@/lib/useMounted';
import { PACK_CATEGORY_ICON, PACK_CATEGORY_LABEL, PACK_CATEGORY_TONE } from '@/pack/data';
import type { PackConcept } from '@/pack/data';
import {
  PACK_JOURNEY_BY_CATEGORY,
  journeyProgress,
  topicPlace,
  type Journey,
} from '@/pack/journeys';
import { PageSkeleton } from '@/components/PageSkeleton';
import { PackImage } from '@/pack/PackImage';
import { BackLink } from '@/pack/RunnerPanels';
import { TopicStars } from '@/pack/TopicStars';
import {
  PACK_TOPIC_BY_ID,
  PACK_TOPIC_GROUPS,
  PACK_TOPIC_STARS_TOTAL,
  focusTopics,
  topicProgressById,
  topicsEnabled,
  type PackTopic,
} from '@/pack/topics';

/**
 * The Topics page: learn the pack one topic at a time.
 *
 * `/learn/` lists every topic (a concept card with questions) under its
 * category, each with the stars earned on it; `/learn/?topic=<id>` is
 * that topic's lesson — the concept in full, its video, the worked
 * example revealed a step at a time — ending in a practice round of the
 * topic's own questions. The topic rides a query param for the same
 * reason the practice route's category does: one statically exported
 * route serves any pack's topics.
 */
export default function LearnPage() {
  return (
    // The fallback is this route's whole prerendered HTML (the topic is
    // read from the URL on the client), so it must not be empty.
    <Suspense fallback={<PageSkeleton />}>
      <Learn />
    </Suspense>
  );
}

function Learn() {
  const params = useSearchParams();
  const { attempts } = useStorageData();
  const mounted = useMounted();
  const topicId = params.get('topic');

  if (!topicsEnabled) {
    return (
      <main className="flex flex-col gap-5">
        <BackLink />
        <div className="rounded-2xl border border-ink-200 bg-surface p-6 text-center text-ink-600 shadow-xs">
          This pack has no topic lessons.
        </div>
      </main>
    );
  }

  // Stars come from stored attempts, which only exist after mount.
  const progress = topicProgressById(mounted ? attempts : []);

  if (topicId !== null) {
    const topic = PACK_TOPIC_BY_ID.get(topicId);
    if (!topic) {
      return (
        <main className="flex flex-col gap-5">
          <BackLink href="/learn/" label="Topics" />
          <div className="rounded-2xl border border-ink-200 bg-surface p-6 text-center text-ink-600 shadow-xs">
            That topic isn’t in this pack.
          </div>
        </main>
      );
    }
    return <Lesson topic={topic} progress={progress.get(topic.id)} />;
  }

  let earned = 0;
  for (const p of progress.values()) earned += p.stars;
  const focus = focusTopics(progress);

  return (
    <main className="flex flex-col gap-6" data-testid="topic-list">
      <BackLink />
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink-900 sm:text-3xl">Topics</h1>
          <p className="mt-1 text-sm text-ink-500">
            Read the lesson, then practise. Three stars means you’ve mastered it.
          </p>
        </div>
        <div
          className="shrink-0 rounded-2xl border border-warn-500/40 bg-warn-100/60 px-3 py-2 text-center"
          data-testid="topic-stars-total"
        >
          <div className="text-lg font-bold leading-none text-ink-900">
            {earned}
            <span className="text-sm font-semibold text-ink-500">/{PACK_TOPIC_STARS_TOTAL}</span>
          </div>
          <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-warn-700">
            stars
          </div>
        </div>
      </header>

      {/* Weak spots first: answered enough to judge, still under the bar. */}
      {focus.length > 0 ? (
        <section className="flex flex-col gap-2.5" data-testid="topic-focus">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-700">
            <Target className="h-5 w-5 text-warn-700" aria-hidden />
            Work on these first
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {focus.map((topic) => (
              <TopicTile
                key={topic.id}
                topic={topic}
                progress={progress.get(topic.id)}
                testidPrefix="focus"
                className="border-warn-500/40 bg-warn-100/60"
                arrowClassName="text-warn-700"
              />
            ))}
          </div>
        </section>
      ) : null}

      {PACK_TOPIC_GROUPS.map((group) => {
        const tone = PACK_CATEGORY_TONE[group.category.key];
        const journey = PACK_JOURNEY_BY_CATEGORY.get(group.category.key);
        if (journey) {
          return (
            <JourneySection
              key={group.category.key}
              journey={journey}
              categoryLabel={group.category.label}
              progress={progress}
              tileClassName={tone?.card}
              arrowClassName={tone?.arrow}
            />
          );
        }
        return (
          <section key={group.category.key} className="flex flex-col gap-2.5">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-700">
              <span aria-hidden>{PACK_CATEGORY_ICON[group.category.key]}</span>
              {group.category.label}
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {group.topics.map((topic) => (
                <TopicTile
                  key={topic.id}
                  topic={topic}
                  progress={progress.get(topic.id)}
                  className={tone?.card}
                  arrowClassName={tone?.arrow}
                />
              ))}
            </div>
          </section>
        );
      })}
    </main>
  );
}

/** A story passage: paragraphs split on blank lines. */
function Story({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2 text-sm leading-relaxed', className)}>
      {storyParagraphs(text).map((para, i) => (
        <p key={i}>{para}</p>
      ))}
    </div>
  );
}

/**
 * A category told as a journey: the intro, then each stop on the path —
 * its passage once the path has reached it, and its topics, which stay
 * open throughout. Clearing a stop (a star on each of its topics) is what
 * moves the story on.
 */
function JourneySection({
  journey,
  categoryLabel,
  progress,
  tileClassName,
  arrowClassName,
}: {
  journey: Journey;
  categoryLabel: string;
  progress: ReadonlyMap<string, TopicProgress>;
  tileClassName?: string;
  arrowClassName?: string;
}) {
  const state = journeyProgress(journey, progress);
  return (
    <section
      className="flex flex-col gap-3"
      data-testid={`journey-${journey.category}`}
      data-complete={state.complete ? 'true' : 'false'}
    >
      {journey.image ? (
        <PackImage
          src={journey.image}
          alt={journey.imageAlt}
          className="aspect-[2/1] w-full rounded-2xl border border-ink-200 object-cover"
        />
      ) : null}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-500">
            {categoryLabel}
          </div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
            <span aria-hidden>{journey.emoji ?? PACK_CATEGORY_ICON[journey.category]}</span>
            {journey.title}
          </h2>
        </div>
        <span
          data-testid={`journey-count-${journey.category}`}
          className="shrink-0 text-sm font-semibold tabular-nums text-ink-600"
        >
          {state.cleared}/{journey.stops.length} stops
        </span>
      </div>

      <Story
        text={journey.intro}
        className="rounded-2xl border border-ink-200 bg-surface p-4 text-ink-700 shadow-xs"
      />

      <ol className="flex flex-col gap-4">
        {journey.stops.map((stop, i) => {
          const s = state.stops[i];
          const isCurrent = i === state.current;
          return (
            <li
              key={i}
              data-testid={`journey-stop-${journey.category}-${i}`}
              data-cleared={s.cleared ? 'true' : 'false'}
              data-revealed={s.revealed ? 'true' : 'false'}
              className="relative flex gap-3"
            >
              {/* The path: a numbered marker and the line to the next stop. */}
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold',
                    s.cleared
                      ? 'border-brand-500 bg-brand-500 text-white'
                      : isCurrent
                        ? 'border-brand-500 bg-surface text-brand-700'
                        : 'border-ink-200 bg-ink-50 text-ink-400',
                  )}
                  aria-hidden
                >
                  {s.cleared ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                {i < journey.stops.length - 1 ? (
                  <span
                    className={cn('mt-1 w-0.5 flex-1', s.cleared ? 'bg-brand-500' : 'bg-ink-200')}
                    aria-hidden
                  />
                ) : null}
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2.5 pb-1">
                <div className="flex items-baseline justify-between gap-2 pt-1">
                  <h3 className="text-base font-semibold text-ink-900">
                    <span className="sr-only">Stop {i + 1}: </span>
                    {stop.title}
                  </h3>
                  <span className="shrink-0 text-xs font-medium text-ink-500">
                    {s.cleared ? 'Cleared' : `${s.topicsDone}/${s.topicsTotal}`}
                  </span>
                </div>
                {s.revealed ? (
                  <Story text={stop.story} className="text-ink-700" />
                ) : (
                  <p
                    data-testid={`journey-sealed-${journey.category}-${i}`}
                    className="flex items-center gap-1.5 text-sm text-ink-500"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden />
                    {sealedStopHint(state, i)}
                  </p>
                )}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {stop.topics.map((topic) => (
                    <TopicTile
                      key={topic.id}
                      topic={topic}
                      progress={progress.get(topic.id)}
                      className={tileClassName}
                      arrowClassName={arrowClassName}
                    />
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {state.complete && journey.ending ? (
        <div
          data-testid={`journey-ending-${journey.category}`}
          className="rounded-2xl border border-brand-500/40 bg-brand-50 p-4"
        >
          <div className="mb-1.5 text-sm font-semibold text-ink-900">Journey complete</div>
          <Story text={journey.ending} className="text-ink-700" />
        </div>
      ) : null}

      {journey.extras.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          <h3 className="text-sm font-semibold text-ink-600">More {categoryLabel} topics</h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {journey.extras.map((topic) => (
              <TopicTile
                key={topic.id}
                topic={topic}
                progress={progress.get(topic.id)}
                className={tileClassName}
                arrowClassName={arrowClassName}
              />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** One topic on the list: its title, coverage, stars — a link to its lesson. */
function TopicTile({
  topic,
  progress: p,
  className,
  arrowClassName,
  testidPrefix = 'topic',
}: {
  topic: PackTopic;
  progress: TopicProgress | undefined;
  className?: string;
  arrowClassName?: string;
  testidPrefix?: string;
}) {
  return (
    <Link
      href={`/learn/?topic=${topic.id}`}
      data-testid={`${testidPrefix}-${topic.id}`}
      className={cn(
        'tap-feedback group flex items-center gap-3 rounded-2xl border p-3.5 shadow-xs transition hover:shadow-md',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-base font-semibold leading-snug text-ink-900">
          {topic.concept.title}
          {topic.concept.video ? (
            <PlayCircle
              className="ml-1.5 inline h-4 w-4 align-[-2px] text-ink-400"
              aria-label="Has a video"
            />
          ) : null}
        </div>
        <div className="mt-0.5 text-sm text-ink-500">
          {p && p.answered > 0
            ? `${p.answered}/${p.total} answered · ${p.pct}% right`
            : `${topic.questions.length} ${topic.questions.length === 1 ? 'question' : 'questions'}`}
        </div>
      </div>
      <TopicStars stars={p?.stars ?? 0} />
      <ArrowRight className={cn('h-4 w-4 shrink-0 transition', arrowClassName)} />
    </Link>
  );
}

function Lesson({ topic, progress }: { topic: PackTopic; progress: TopicProgress | undefined }) {
  const { concept } = topic;
  const hint = progress ? nextStarHint(progress) : null;
  const place = topicPlace(topic.id);
  const practise = (
    <Link
      href={`/practice/?topic=${topic.id}`}
      data-testid="topic-practise"
      className={buttonStyles({ size: 'lg', block: true })}
    >
      <Play className="h-4 w-4" />
      Practise {concept.title}
    </Link>
  );
  return (
    <main className="flex flex-col gap-5" data-testid="topic-lesson">
      <BackLink href="/learn/" label="Topics" />
      <header>
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-500">
          {place ? (
            <span data-testid="lesson-journey-stop">
              {place.journey.title} · Stop {place.stopIndex + 1}: {place.stop.title}
            </span>
          ) : (
            (PACK_CATEGORY_LABEL[topic.categoryKey] ?? topic.categoryKey)
          )}
        </div>
        <h1 className="mt-1 text-2xl font-bold text-ink-900 sm:text-3xl">{concept.title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-500">
          <TopicStars stars={progress?.stars ?? 0} />
          <span>
            {progress && progress.answered > 0
              ? `${progress.answered}/${progress.total} answered · ${progress.pct}% right`
              : `${topic.questions.length} ${topic.questions.length === 1 ? 'question' : 'questions'}`}
          </span>
          {hint ? <span className="font-medium text-ink-700">{hint}</span> : null}
        </div>
      </header>

      <section className="rounded-2xl border border-ink-200 bg-surface p-5 text-[15px] leading-relaxed text-ink-800 shadow-xs">
        <McqMarkdown text={concept.body} />
      </section>

      {concept.video ? <LessonVideo video={concept.video} /> : null}

      {concept.example ? <WorkedExample example={concept.example} /> : null}

      {concept.commonMistakes && concept.commonMistakes.length > 0 ? (
        <section className="rounded-2xl border border-warn-500/40 bg-warn-100/60 p-5 shadow-xs">
          <h2 className="text-base font-semibold text-ink-900">Watch out for</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px] leading-relaxed text-ink-800">
            {concept.commonMistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {practise}
    </main>
  );
}

/**
 * The lesson's video. A YouTube URL plays in place — from the
 * privacy-enhanced host, and only once tapped, so opening a lesson never
 * contacts YouTube by itself (and an offline lesson still reads). Any
 * other URL, and the "open" link under the player, leaves the app.
 */
export function LessonVideo({ video }: { video: NonNullable<PackConcept['video']> }) {
  const [playing, setPlaying] = useState(false);
  const id = youtubeVideoId(video.url);
  const title = video.title ?? 'Watch the video';
  return (
    <section
      className="overflow-hidden rounded-2xl border border-ink-200 bg-surface shadow-xs"
      data-testid="lesson-video"
    >
      {id ? (
        playing ? (
          <div className="aspect-video w-full bg-night-900">
            <iframe
              className="h-full w-full"
              src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
              title={title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            data-testid="lesson-video-play"
            className="tap-feedback flex aspect-video w-full flex-col items-center justify-center gap-3 bg-night-800 text-white"
          >
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/15">
              <Play className="h-8 w-8 fill-white" />
            </span>
            <span className="px-6 text-center text-sm font-semibold">Play the video</span>
          </button>
        )
      ) : null}
      <a
        href={video.url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between gap-3 p-4 text-left"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-ink-900">{title}</span>
          {video.channel ? (
            <span className="block text-xs text-ink-500">{video.channel}</span>
          ) : null}
        </span>
        <ExternalLink className="h-4 w-4 shrink-0 text-ink-400" aria-label="Opens in a new tab" />
      </a>
    </section>
  );
}

/** The worked example, one step at a time: read the question, try it,
 *  then tap through the method to the answer. */
function WorkedExample({ example }: { example: NonNullable<PackConcept['example']> }) {
  const steps = example.steps ?? [];
  // Steps shown so far; one past the last step reveals the answer.
  const [shown, setShown] = useState(0);
  const done = shown > steps.length;
  return (
    <section
      className="rounded-2xl border border-brand-500/30 bg-brand-50 p-5 shadow-xs"
      data-testid="worked-example"
    >
      <h2 className="text-base font-semibold text-ink-900">Worked example</h2>
      <div className="mt-2 text-[15px] font-medium leading-relaxed text-ink-900">
        <McqMarkdown text={example.question} />
      </div>
      {shown > 0 && steps.length > 0 ? (
        <ol className="mt-3 space-y-2">
          {steps.slice(0, shown).map((s, i) => (
            <li key={i} className="flex gap-2.5 text-[14.5px] leading-relaxed text-ink-800">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-[11px] font-bold text-brand-700">
                {i + 1}
              </span>
              <span>
                <McqMarkdown text={s} />
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {done ? (
        <div
          className="mt-3 rounded-xl bg-success-100 px-3.5 py-2.5 text-[15px] font-semibold text-success-700"
          data-testid="worked-example-answer"
        >
          Answer: {example.answer}
        </div>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          className="mt-3"
          onClick={() => setShown((n) => n + 1)}
          data-testid="worked-example-next"
        >
          {shown === 0
            ? steps.length > 0
              ? 'Show me how'
              : 'Show the answer'
            : shown < steps.length
              ? 'Next step'
              : 'Show the answer'}
        </Button>
      )}
    </section>
  );
}
