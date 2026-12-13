import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { PageRail } from '@/components/editor/PageRail'

const desktop = vi.hoisted(() => ({
  edit: vi.fn(async () => ({})),
  show: vi.fn(async () => undefined),
  runPipeline: vi.fn(async () => undefined),
}))
const pages = [1, 2, 3].map((number) => ({
  id: `page-${number}`,
  size: { width: 800, height: 1200 },
  background: null,
  texts: 0,
  translated: 0,
}))

vi.mock('@koharu/ipc/protocol', () => ({
  commands: {
    edit: desktop.edit,
    show: desktop.show,
    runPipeline: desktop.runPipeline,
    getPageThumbnail: vi.fn(async () => new ArrayBuffer(0)),
  },
}))
vi.mock('@/lib/queries', () => ({
  send: (command: (...args: unknown[]) => Promise<unknown>, ...args: unknown[]) =>
    void command(...args),
  thumbnailKey: ['thumbnail'],
  hardwareKey: ['hardware'],
  refresh: vi.fn(async () => undefined),
  useHardware: () => ({ data: undefined }),
  useImportPages: () => ({ importPages: vi.fn(), importing: false }),
  usePage: () => ({ data: { id: 'page-1' } }),
  useProject: () => ({ data: { pages, revisions: {} } }),
}))

function renderRail() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PageRail />
    </QueryClientProvider>,
  )
}

describe('page rail', () => {
  it('turns the page with PageDown and Ctrl+scroll over the list', async () => {
    const view = renderRail()
    fireEvent.keyDown(document, { key: 'PageDown', code: 'PageDown' })
    await waitFor(() => expect(desktop.show).toHaveBeenCalledWith('page-2', null))

    desktop.show.mockClear()
    fireEvent.wheel(view.container.querySelector('aside')!, { ctrlKey: true, deltaY: 100 })
    await waitFor(() => expect(desktop.show).toHaveBeenCalledWith('page-2', null))

    // A plain scroll over the list still scrolls it.
    desktop.show.mockClear()
    fireEvent.wheel(view.container.querySelector('aside')!, { deltaY: 100 })
    expect(desktop.show).not.toHaveBeenCalled()
  })

  it('merges a page down from its menu, and offers no merge on the last page', async () => {
    const user = userEvent.setup()
    renderRail()

    await user.click(screen.getByRole('button', { name: 'Actions for Page 3' }))
    expect(await screen.findByRole('menuitem', { name: 'Merge page down' })).toHaveAttribute(
      'data-disabled',
    )
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Actions for Page 1' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Merge page down' }))
    await waitFor(() =>
      expect(desktop.edit).toHaveBeenCalledWith({
        label: 'merge_page_down',
        ops: [{ op: 'merge_page_down', page: 'page-1' }],
      }),
    )
  })

  it('runs every pipeline stage on a page from its menu', async () => {
    const user = userEvent.setup()
    renderRail()

    await user.click(screen.getByRole('button', { name: 'Actions for Page 1' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Run all stages' }))
    await waitFor(() =>
      expect(desktop.runPipeline).toHaveBeenCalledWith({ pages: ['page-1'] }, [
        'detect',
        'recognize',
        'inpaint',
        'translate',
      ]),
    )
  })
})
