import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { CanvasCommandBar } from '@/components/editor/CanvasCommandBar'
import { useKoharuStore } from '@/lib/store'

const desktop = vi.hoisted(() => ({
  runPipeline: vi.fn(async () => undefined),
  stopPipeline: vi.fn(async () => undefined),
  edit: vi.fn(async () => undefined),
}))
const pages = Array.from({ length: 30 }, (_, index) => ({ id: `page-${index + 1}` }))

vi.mock('@koharu/ipc/protocol', () => ({
  commands: {
    runPipeline: desktop.runPipeline,
    stopPipeline: desktop.stopPipeline,
    edit: desktop.edit,
  },
}))
vi.mock('@/lib/queries', () => ({
  send: (command: (...args: unknown[]) => Promise<unknown>, ...args: unknown[]) =>
    void command(...args),
  usePage: () => ({ data: { id: 'page-20' } }),
  useProject: () => ({ data: { pages, meta: { styles: {} } } }),
  useModels: () => ({ data: [], isFetching: false, refetch: vi.fn() }),
  usePreferences: () => ({
    data: { pipeline: { translator: { model: 'koharu/index-translate-9b', target: 'en' } } },
  }),
  useSavePreferences: () => ({ mutate: vi.fn(), isPending: false }),
}))

const stages = ['detect', 'recognize', 'inpaint', 'translate']

describe('canvas command bar run scope', () => {
  it('runs from the shown page to the last', async () => {
    const user = userEvent.setup()
    useKoharuStore.setState({ processingScope: 'project', processingRange: null })
    render(<CanvasCommandBar />)

    await user.click(screen.getByRole('button', { name: /Scope All pages/ }))
    await user.click(await screen.findByRole('button', { name: /From this page/ }))
    await user.click(screen.getByRole('button', { name: 'Run processing' }))

    await waitFor(() =>
      expect(desktop.runPipeline).toHaveBeenCalledWith(
        { pages: pages.slice(19).map((page) => page.id) },
        stages,
      ),
    )
  })

  it('runs a page range confirmed in the dialog', async () => {
    const user = userEvent.setup()
    desktop.runPipeline.mockClear()
    useKoharuStore.setState({ processingScope: 'project', processingRange: null })
    render(<CanvasCommandBar />)

    await user.click(screen.getByRole('button', { name: /Scope All pages/ }))
    await user.click(await screen.findByRole('button', { name: /Page range/ }))

    const from = await screen.findByLabelText('From page')
    const to = screen.getByLabelText('To page')
    expect(from).toHaveValue(20)
    expect(to).toHaveValue(30)
    await user.clear(from)
    await user.type(from, '5')
    await user.clear(to)
    await user.type(to, '8')
    await user.click(screen.getByRole('button', { name: 'Run' }))

    await waitFor(() =>
      expect(desktop.runPipeline).toHaveBeenCalledWith(
        { pages: ['page-5', 'page-6', 'page-7', 'page-8'] },
        stages,
      ),
    )
    expect(useKoharuStore.getState().processingRange).toEqual({ from: 5, to: 8 })
  })
})

describe('project language and instructions', () => {
  it('sets the source language as a project edit', async () => {
    const user = userEvent.setup()
    desktop.edit.mockClear()
    render(<CanvasCommandBar />)
    await user.click(screen.getByRole('button', { name: 'Processing settings' }))
    await user.click(await screen.findByRole('button', { name: /Source language/ }))
    await user.click(await screen.findByRole('button', { name: /Simplified Chinese/ }))
    await waitFor(() =>
      expect(desktop.edit).toHaveBeenCalledWith({
        label: 'source_language',
        ops: [{ op: 'update_meta', patch: { source_language: 'zh-Hans' } }],
      }),
    )
  })
})
