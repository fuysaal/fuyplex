import type { Node, PaneId } from '../layout/splitTree'
import { layoutRects } from '../layout/paneRects'

interface Props {
  root: Node
  focused: PaneId
  /** Pane filling the tab; the others stay mounted (sessions alive) but hidden. */
  zoomed: PaneId | null
  active: boolean
  render(id: PaneId, focused: boolean, hidden: boolean): React.ReactNode
}

const FULL = { x: 0, y: 0, w: 100, h: 100 }

export default function PaneTree({
  root,
  focused,
  zoomed,
  active,
  render
}: Props): React.JSX.Element {
  const rects = layoutRects(root)
  const multi = rects.length > 1 && zoomed === null
  return (
    <div className={active ? 'tab-pane active' : 'tab-pane'}>
      {rects.map((rect) => {
        const isFocus = rect.id === focused
        // Hidden panes keep their own rect so they are never resized to zero.
        const hidden = zoomed !== null && rect.id !== zoomed
        const r = rect.id === zoomed ? FULL : rect
        return (
          <div
            key={rect.id}
            className={'pane' + (multi && isFocus ? ' focused' : '') + (hidden ? ' hidden' : '')}
            style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}
            inert={hidden}
            aria-hidden={hidden || undefined}
          >
            {render(rect.id, isFocus && active, hidden)}
          </div>
        )
      })}
    </div>
  )
}
