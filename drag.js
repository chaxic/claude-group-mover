// Added to the end of Claude Code's webview as source text, so these functions may use
// only each other and the page. They are declarations because the page can draw its
// list before the end of the file has run.

var __cgmDrag

/** Returns `groups` itself when the move would change nothing. */
function __cgmMove(groups, from, target, after) {
  const moved = groups.find(group => group.id === from)
  if (!moved || from === target || !groups.some(group => group.id === target)) return groups
  const rest = groups.filter(group => group !== moved)
  rest.splice(rest.findIndex(group => group.id === target) + (after ? 1 : 0), 0, moved)
  return rest.every((group, i) => group === groups[i]) ? groups : rest
}

function __cgmHideLine() {
  __cgmDrag?.line?.remove()
  if (__cgmDrag) __cgmDrag.line = undefined
}

function __cgmShowLine(rect, after) {
  let { line } = __cgmDrag
  if (!line) {
    line = __cgmDrag.line = document.createElement('div')
    Object.assign(line.style, {
      position: 'fixed',
      height: '2px',
      zIndex: '10000',
      pointerEvents: 'none',
      background: 'var(--vscode-focusBorder, Highlight)',
    })
    document.body.append(line)
  }
  line.style.left = `${rect.left}px`
  line.style.width = `${rect.width}px`
  line.style.top = `${(after ? rect.bottom : rect.top) - 1}px`
}

function __cgmEnd() {
  __cgmHideLine()
  __cgmDrag = undefined
}

/** Props that let a group be dragged by its header. */
function __cgmHeader(id) {
  return {
    draggable: true,
    onDragStart(event) {
      __cgmEnd()
      __cgmDrag = { id }
      event.dataTransfer.setData('application/x-claude-group-mover', id)
      event.dataTransfer.effectAllowed = 'move'
    },
    onDragEnd: __cgmEnd,
  }
}

/** Claude's own drop props for a group, which still handle dragged sessions. */
function __cgmSection(own, id, groupsRef, save) {
  const isGroup = event =>
    __cgmDrag !== undefined &&
    event.dataTransfer.types.includes('application/x-claude-group-mover')
  function landing(event) {
    const groups = groupsRef.current
    if (!groups || !save) return undefined
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + rect.height / 2
    const moved = __cgmMove(groups, __cgmDrag.id, id, after)
    return moved === groups ? undefined : { moved, rect, after }
  }
  function over(event) {
    const spot = landing(event)
    if (!spot) return __cgmHideLine()
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    __cgmShowLine(spot.rect, spot.after)
  }
  return {
    onDragEnter: event => (isGroup(event) ? over(event) : own.onDragEnter(event)),
    onDragOver: event => (isGroup(event) ? over(event) : own.onDragOver(event)),
    onDragLeave(event) {
      if (!isGroup(event)) own.onDragLeave(event)
      else if (!event.currentTarget.contains(event.relatedTarget)) __cgmHideLine()
    },
    onDrop(event) {
      if (!isGroup(event)) return own.onDrop(event)
      const spot = landing(event)
      event.preventDefault()
      __cgmEnd()
      if (spot) save(spot.moved)
    },
  }
}
