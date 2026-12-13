'use client'

import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Play,
  Settings,
  Sparkles,
  Square,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MenuPanel } from '@/components/controls/MenuPanel'
import { ModelPicker } from '@/components/controls/ModelPicker'
import { OutputPicker } from '@/components/controls/OutputPicker'
import { modelName, vendorOf } from '@/lib/models'
import { send, useModels, usePreferences, useProject, useSavePreferences } from '@/lib/queries'
import { setProjectInstructions, setSourceLanguage } from '@/lib/scene'
import { pipelineStages, useKoharuStore, type PageRange, type PipelineScope } from '@/lib/store'
import { languageName } from '@/lib/translation'
import {
  commands,
  type Model,
  type Preferences,
  type Stage,
  type TranslatorConfig,
} from '@koharu/ipc/protocol'
import { Button } from '@koharu/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@koharu/ui/components/dialog'
import { Input } from '@koharu/ui/components/input'
import { Label } from '@koharu/ui/components/label'
import { Popover, PopoverContent, PopoverTrigger } from '@koharu/ui/components/popover'
import { Textarea } from '@koharu/ui/components/textarea'
import { cn } from '@koharu/ui/lib/utils'

type SelectorView = 'root' | 'model' | 'stages' | 'output' | 'source' | 'instructions'

/** The source languages a project can declare: the ones the recognizers read. */
const SOURCE_LANGUAGES = ['ja', 'zh-Hans', 'zh-Hant', 'ko', 'en']

export function InferenceControl({
  onRun,
  disabled,
  pageCount,
  activePage,
}: {
  onRun: (scope: PipelineScope, stages: Stage[], range?: PageRange) => void
  disabled: boolean
  /** How many pages the project holds. */
  pageCount: number
  /** The shown page's number, 1-based; 0 when no page is shown. */
  activePage: number
}) {
  const { t } = useTranslation()
  const scope = useKoharuStore((state) => state.processingScope)
  const stages = useKoharuStore((state) => state.processingStages)
  const setScope = useKoharuStore((state) => state.setProcessingScope)
  const setStages = useKoharuStore((state) => state.setProcessingStages)
  const jobs = useKoharuStore((state) => state.jobs)
  const selectedPages = useKoharuStore((state) => state.selectedPages)
  const range = useKoharuStore((state) => state.processingRange)
  const running = Object.values(jobs).find((job) => job.state === 'running') ?? null
  const unavailable =
    (scope === 'selected-pages' && selectedPages.length === 0) ||
    (scope === 'page-range' && !range) ||
    pageCount === 0

  return (
    <div className='flex items-center gap-1'>
      <RuntimeSelector stages={stages} running={Boolean(running)} onStagesChange={setStages} />
      <ScopeControl
        scope={scope}
        selectionCount={selectedPages.length}
        pageCount={pageCount}
        activePage={activePage}
        disabled={Boolean(running)}
        onScopeChange={setScope}
        onRunRange={(next) => onRun('page-range', stages, next)}
      />

      <Button
        type='button'
        size='sm'
        className={cn(
          'rounded-lg px-2.5 text-[11px]',
          !running && 'bg-primary/80 hover:bg-primary/90',
        )}
        disabled={(disabled || unavailable) && !running}
        aria-label={running ? t('inference.stopProcessing') : t('inference.runProcessing')}
        onClick={
          running
            ? () => send(commands.stopPipeline)
            : () => onRun(scope, stages, range ?? undefined)
        }
      >
        {running ? <Square className='size-3 fill-current' /> : <Play className='size-3' />}
        <span>{running ? t('inference.stop') : t('inference.run')}</span>
      </Button>
    </div>
  )
}

function RuntimeSelector({
  stages,
  running,
  onStagesChange,
}: {
  stages: Stage[]
  running: boolean
  onStagesChange: (stages: Stage[]) => void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<SelectorView>('root')
  const preferences = usePreferences().data
  const models = useModels()
  const saveModel = useSavePreferences()
  const saveOutput = useSavePreferences()
  const setSettingsOpen = useKoharuStore((state) => state.setSettingsOpen)
  const meta = useProject().data?.meta
  const sourceLanguage = meta?.source_language ?? null
  const projectInstructions = meta?.instructions ?? ''
  const [instructionsDraft, setInstructionsDraft] = useState('')
  const translator = preferences?.pipeline.translator ?? null
  const model = translator?.model || null
  const choices = availableModels(model, models.data ?? [])
  const modelLabel = model ? modelName(choices, model) : t('inference.noModel')
  const target = translator?.target
  const outputLabel = target ? languageName(target, i18n.language) : t('inference.notSet')

  /** The preferences with the translator's section changed. */
  const withTranslator = (preferences: Preferences, change: Partial<TranslatorConfig>) => ({
    ...preferences,
    pipeline: {
      ...preferences.pipeline,
      translator: { ...preferences.pipeline.translator, ...change },
    },
  })

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    setView('root')
    if (next) void models.refetch()
  }

  const chooseModel = (next: string) => {
    if (!preferences || saveModel.isPending) return
    if (next === model) {
      setView('root')
      return
    }
    saveModel.mutate(withTranslator(preferences, { model: next }))
  }

  const chooseSource = (next: string) => {
    void setSourceLanguage(next === 'auto' ? null : next)
    setView('root')
  }

  const saveInstructions = () => {
    if (instructionsDraft !== projectInstructions) {
      void setProjectInstructions(instructionsDraft)
    }
    setView('root')
  }

  const chooseOutput = (next: string) => {
    if (!preferences || saveOutput.isPending) return
    saveOutput.mutate(withTranslator(preferences, { target: next }))
  }

  const toggleStage = (stage: Stage) => {
    if (stages.includes(stage)) {
      if (stages.length > 1) onStagesChange(stages.filter((candidate) => candidate !== stage))
      return
    }
    onStagesChange(
      pipelineStages.filter((candidate) => candidate === stage || stages.includes(candidate)),
    )
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        type='button'
        aria-label={t('inference.selector')}
        className={cn(
          'flex h-7 max-w-52 items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2 text-[10px] text-muted-foreground transition-colors outline-none hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25 data-open:bg-primary/10 data-open:text-foreground',
          running && 'text-foreground',
        )}
      >
        {running ? (
          <Sparkles className='size-3 shrink-0 text-primary' />
        ) : (
          <Bot className='size-3 shrink-0 text-primary' />
        )}
        <span className='min-w-0 truncate'>{modelLabel}</span>
        <ChevronDown className='size-3 shrink-0' />
      </PopoverTrigger>

      <PopoverContent align='start' sideOffset={4} className='w-64 gap-0 overflow-hidden p-1'>
        {view === 'root' && (
          <div className='grid gap-0.5' aria-label={t('inference.shortcuts')}>
            <SelectorRow
              label={t('inference.model')}
              value={modelLabel}
              onClick={() => setView('model')}
            />
            <SelectorRow
              label={t('inference.stages')}
              value={
                stages.length === 1
                  ? t(`phase.${stages[0]}`)
                  : t('inference.stageCount', { count: stages.length })
              }
              onClick={() => setView('stages')}
            />
            <SelectorRow
              label={t('inference.output')}
              value={outputLabel}
              onClick={() => setView('output')}
            />
            <SelectorRow
              label={t('inference.sourceLanguage')}
              value={
                sourceLanguage
                  ? languageName(sourceLanguage, i18n.language)
                  : t('inference.sourceLanguageAuto')
              }
              onClick={() => setView('source')}
            />
            <SelectorRow
              label={t('inference.projectInstructions')}
              value={projectInstructions.trim() ? t('inference.set') : t('inference.notSet')}
              onClick={() => {
                setInstructionsDraft(projectInstructions)
                setView('instructions')
              }}
            />
            <div className='my-1 border-t border-border/70' />
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 justify-start gap-2 rounded-md px-2 text-[11px] font-normal text-muted-foreground hover:bg-primary/10 hover:text-foreground'
              onClick={() => {
                setOpen(false)
                setSettingsOpen(true)
              }}
            >
              <Settings className='size-3.5' /> {t('menu.settings')}
            </Button>
          </div>
        )}

        {view === 'model' && (
          <ModelPicker
            value={model}
            models={choices}
            loading={models.isFetching}
            disabled={running || saveModel.isPending}
            onBack={() => setView('root')}
            onSelect={chooseModel}
          />
        )}

        {view === 'stages' && (
          <MenuPanel title={t('inference.pipelineStages')} onBack={() => setView('root')}>
            <div className='grid min-w-0 gap-0.5'>
              {pipelineStages.map((stage) => (
                <SelectorOption
                  key={stage}
                  value={stage}
                  label={t(`phase.${stage}`)}
                  detail={t(`phaseDescription.${stage}`)}
                  selected={stages.includes(stage)}
                  onSelect={toggleStage}
                />
              ))}
            </div>
          </MenuPanel>
        )}

        {view === 'source' && (
          <MenuPanel title={t('inference.sourceLanguage')} onBack={() => setView('root')}>
            <div className='grid min-w-0 gap-0.5'>
              <SelectorOption
                value='auto'
                label={t('inference.sourceLanguageAuto')}
                detail={t('inference.sourceLanguageAutoDescription')}
                selected={sourceLanguage === null}
                onSelect={chooseSource}
              />
              {SOURCE_LANGUAGES.map((language) => (
                <SelectorOption
                  key={language}
                  value={language}
                  label={languageName(language, i18n.language)}
                  detail={t('inference.sourceLanguageDescription')}
                  selected={sourceLanguage === language}
                  onSelect={chooseSource}
                />
              ))}
            </div>
          </MenuPanel>
        )}

        {view === 'instructions' && (
          <MenuPanel title={t('inference.projectInstructions')} onBack={saveInstructions}>
            <div className='grid gap-2 p-1'>
              <p className='text-[10px] leading-4 text-muted-foreground'>
                {t('inference.projectInstructionsDescription')}
              </p>
              <Textarea
                aria-label={t('inference.projectInstructions')}
                value={instructionsDraft}
                className='min-h-28 resize-none text-[12px] leading-5'
                onChange={(event) => setInstructionsDraft(event.currentTarget.value)}
                onBlur={saveInstructions}
              />
            </div>
          </MenuPanel>
        )}

        {view === 'output' && translator && (
          <OutputPicker
            targetLanguage={translator.target ?? 'en'}
            disabled={running}
            saving={saveOutput.isPending}
            onBack={() => setView('root')}
            onChange={chooseOutput}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

/** What Run processes, beside the Run button where the choice is made: the
 * whole project, the selected pages, from the shown page to the last, or a
 * page range. Its label is the scope in force. */
function ScopeControl({
  scope,
  selectionCount,
  pageCount,
  activePage,
  disabled,
  onScopeChange,
  onRunRange,
}: {
  scope: PipelineScope
  selectionCount: number
  pageCount: number
  activePage: number
  disabled: boolean
  onScopeChange: (scope: PipelineScope) => void
  /** Runs the chosen stages on a page range the user just confirmed. */
  onRunRange: (range: PageRange) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [rangeOpen, setRangeOpen] = useState(false)
  const range = useKoharuStore((state) => state.processingRange)
  const setRange = useKoharuStore((state) => state.setProcessingRange)
  const label =
    scope === 'from-page'
      ? t('inference.scopeShort.pages', { from: activePage, to: pageCount })
      : scope === 'page-range' && range
        ? t('inference.scopeShort.pages', { from: range.from, to: range.to })
        : scope === 'project'
          ? t('inference.scopeShort.project')
          : t('inference.scopeShort.selected-pages')

  const choose = (next: PipelineScope) => {
    onScopeChange(next)
    setOpen(false)
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          type='button'
          disabled={disabled}
          aria-label={`${t('inference.scope')} ${label}`}
          className='flex h-7 max-w-40 items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2 text-[10px] text-muted-foreground transition-colors outline-none hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50 data-open:bg-primary/10 data-open:text-foreground'
        >
          <span className='min-w-0 truncate'>{label}</span>
          <ChevronDown className='size-3 shrink-0' />
        </PopoverTrigger>
        <PopoverContent align='start' sideOffset={4} className='w-64 gap-0 overflow-hidden p-1'>
          <div className='grid min-w-0 gap-0.5' aria-label={t('inference.scope')}>
            <SelectorOption
              value='project'
              label={t('inference.entireProject')}
              detail={t('inference.entireProjectDescription')}
              selected={scope === 'project'}
              onSelect={choose}
            />
            <SelectorOption
              value='from-page'
              label={t('inference.fromThisPage')}
              detail={t('inference.fromThisPageDescription', {
                page: activePage,
                total: pageCount,
              })}
              selected={scope === 'from-page'}
              disabled={activePage === 0}
              onSelect={choose}
            />
            <SelectorOption
              value='page-range'
              label={t('inference.pageRange')}
              detail={
                range
                  ? t('inference.pageRangeChosen', { from: range.from, to: range.to })
                  : t('inference.pageRangeDescription')
              }
              selected={scope === 'page-range'}
              disabled={pageCount === 0}
              onSelect={() => {
                setOpen(false)
                setRangeOpen(true)
              }}
            />
            <SelectorOption
              value='selected-pages'
              label={t('inference.selectedPages')}
              detail={
                selectionCount
                  ? t('inference.selectedCount', { count: selectionCount })
                  : t('inference.selectPagesFirst')
              }
              selected={scope === 'selected-pages'}
              disabled={selectionCount === 0}
              onSelect={choose}
            />
          </div>
        </PopoverContent>
      </Popover>
      <PageRangeDialog
        open={rangeOpen}
        pageCount={pageCount}
        activePage={activePage}
        initial={range}
        onOpenChange={setRangeOpen}
        onRun={(next) => {
          setRange(next)
          onScopeChange('page-range')
          setRangeOpen(false)
          onRunRange(next)
        }}
      />
    </>
  )
}

/** The pages a run covers, by number: from a page to a page, both included.
 * Confirming runs them at once. */
function PageRangeDialog({
  open,
  pageCount,
  activePage,
  initial,
  onOpenChange,
  onRun,
}: {
  open: boolean
  pageCount: number
  activePage: number
  initial: PageRange | null
  onOpenChange: (open: boolean) => void
  onRun: (range: PageRange) => void
}) {
  const { t } = useTranslation()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  useEffect(() => {
    if (open) {
      setFrom(String(initial?.from ?? Math.max(activePage, 1)))
      setTo(String(initial?.to ?? pageCount))
    }
    // The fields take the remembered range, or this page to the last, each
    // time the dialog opens; edits while it is open are the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const clamp = (value: string) => {
    const number = Number.parseInt(value, 10)
    return Number.isNaN(number) ? null : Math.min(Math.max(number, 1), pageCount)
  }
  const start = clamp(from)
  const end = clamp(to)
  const valid = start !== null && end !== null && start <= end

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xs'>
        <DialogHeader>
          <DialogTitle>{t('inference.runOnPages')}</DialogTitle>
          <DialogDescription>
            {t('inference.runOnPagesDescription', { total: pageCount })}
          </DialogDescription>
        </DialogHeader>
        <div className='flex items-end gap-2'>
          <div className='grid flex-1 gap-1.5'>
            <Label htmlFor='run-from-page'>{t('inference.fromPage')}</Label>
            <Input
              id='run-from-page'
              type='number'
              min={1}
              max={pageCount}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className='grid flex-1 gap-1.5'>
            <Label htmlFor='run-to-page'>{t('inference.toPage')}</Label>
            <Input
              id='run-to-page'
              type='number'
              min={1}
              max={pageCount}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type='button' variant='ghost' size='sm' onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type='button'
            size='sm'
            disabled={!valid}
            onClick={() => valid && onRun({ from: start, to: end })}
          >
            {t('inference.run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SelectorRow({
  label,
  value,
  onClick,
}: {
  label: string
  value: string
  onClick: () => void
}) {
  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      aria-label={`${label} ${value}`}
      className='h-7 min-w-0 justify-start gap-3 overflow-hidden rounded-md px-2 text-[11px] font-normal hover:bg-primary/10'
      onClick={onClick}
    >
      <span className='shrink-0'>{label}</span>
      <span className='ml-auto min-w-0 flex-1 truncate text-right text-muted-foreground'>
        {value}
      </span>
      <ChevronRight className='size-3.5 shrink-0 text-muted-foreground' />
    </Button>
  )
}

function SelectorOption<Value extends string>({
  value,
  label,
  detail,
  selected,
  disabled = false,
  onSelect,
}: {
  value: Value
  label: string
  detail: string
  selected: boolean
  disabled?: boolean
  onSelect: (value: Value) => void
}) {
  return (
    <Button
      type='button'
      variant='ghost'
      aria-pressed={selected}
      disabled={disabled}
      className='h-auto min-h-9 justify-start gap-2 rounded-lg px-2 py-1 text-left font-normal hover:bg-primary/10'
      onClick={() => onSelect(value)}
    >
      <span className='min-w-0 flex-1'>
        <span className='block text-[11px]'>{label}</span>
        <span className='block text-[9px] text-muted-foreground'>{detail}</span>
      </span>
      {selected && <Check className='size-3.5 shrink-0 text-primary' />}
    </Button>
  )
}

/** The models to pick from, with the one the preferences hold first when the list lacks it. */
function availableModels(selected: string | null, models: Model[]): Model[] {
  if (!selected || models.some((model) => model.reference === selected)) return models
  return [
    {
      reference: selected,
      name: selected,
      vendor: vendorOf(selected),
      images: false,
      tools: false,
    },
    ...models,
  ]
}
