'use client'

import { InferenceControl } from '@/components/editor/InferenceControl'
import { send, usePage, useProject } from '@/lib/queries'
import { pipelineStages, useKoharuStore, type PageRange, type PipelineScope } from '@/lib/store'
import { commands, type Stage, type Target } from '@koharu/ipc/protocol'

export function CanvasCommandBar() {
  const page = usePage().data
  const pages = useProject().data?.pages ?? []
  const selectedPages = useKoharuStore((state) => state.selectedPages)
  const jobs = useKoharuStore((state) => state.jobs)
  const running = Object.values(jobs).find((job) => job.state === 'running')
  const activeIndex = pages.findIndex((candidate) => candidate.id === page?.id)

  const run = (scope: PipelineScope, stages: Stage[], range?: PageRange) => {
    const ids = pages.map((candidate) => candidate.id)
    const target: Target =
      scope === 'project'
        ? 'project'
        : scope === 'selected-pages'
          ? { pages: selectedPages }
          : scope === 'from-page'
            ? { pages: ids.slice(Math.max(activeIndex, 0)) }
            : { pages: ids.slice(range!.from - 1, range!.to) }
    // A run takes its stages in the pipeline's order, whichever order they were picked in.
    const ordered = pipelineStages.filter((stage) => stages.includes(stage))
    send(commands.runPipeline, target, ordered)
  }

  return (
    <header className='flex h-10 shrink-0 items-center gap-2 border-b border-border/80 bg-[var(--surface-toolbar)] px-2.5'>
      <div className='min-w-0 flex-1' />
      <InferenceControl
        disabled={!page || Boolean(running)}
        pageCount={pages.length}
        activePage={activeIndex + 1}
        onRun={run}
      />
    </header>
  )
}
