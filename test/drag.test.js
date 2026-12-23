const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const code = fs.readFileSync(path.join(__dirname, '../drag.js'), 'utf8')
const TYPE = 'application/x-claude-group-mover'

// Four groups, each 100px tall, stacked from the top.
function page() {
  const lines = new Set()
  const document = {
    body: { append: line => lines.add(line) },
    createElement: () => ({ style: {}, remove() { lines.delete(this) } }),
  }
  const { header, section } = new Function(
    'document',
    `${code}\nreturn { header: __cgmHeader, section: __cgmSection }`,
  )(document)
  const ref = { current: ['a', 'b', 'c', 'd'].map(id => ({ id })) }
  const own = []
  const ownProps = Object.fromEntries(
    ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop'].map(name => [name, () => own.push(name)]),
  )
  const save = groups => (ref.current = groups)
  const event = (types, top = 0, y = 0) => ({
    clientY: y,
    prevented: false,
    preventDefault() { this.prevented = true },
    dataTransfer: { types, setData(type) { types.push(type) } },
    currentTarget: {
      contains: () => false,
      getBoundingClientRect: () => ({ top, bottom: top + 100, height: 100, left: 0, width: 50 }),
    },
  })
  const order = () => ref.current.map(({ id }) => id).join('')
  const at = (id, y) => {
    const top = order().indexOf(id) * 100
    return [section(ownProps, id, ref, save), event([TYPE], top, top + y)]
  }
  return { header, lines, own, event, order, at }
}

function drag(from, to, y) {
  const p = page()
  p.header(from).onDragStart(p.event([]))
  const [props, over] = p.at(to, y)
  props.onDragOver(over)
  const line = [...p.lines][0]?.style.top
  props.onDrop(p.at(to, y)[1])
  assert.equal(p.lines.size, 0)
  assert.deepEqual(p.own, [])
  return { order: p.order(), line, allowed: over.prevented }
}

test('a group lands before or after the one it is dropped on', () => {
  assert.deepEqual(drag('d', 'a', 10), { order: 'dabc', line: '-1px', allowed: true })
  assert.deepEqual(drag('a', 'd', 90), { order: 'bcda', line: '399px', allowed: true })
  assert.deepEqual(drag('a', 'c', 10), { order: 'bacd', line: '199px', allowed: true })
  assert.deepEqual(drag('d', 'b', 90), { order: 'abdc', line: '199px', allowed: true })
})

test('a drop that would change nothing is not offered', () => {
  for (const [from, to, y] of [['b', 'b', 90], ['b', 'a', 90], ['b', 'c', 10]]) {
    assert.deepEqual(drag(from, to, y), { order: 'abcd', line: undefined, allowed: false })
  }
})

test('dragged sessions still go to Claude', () => {
  const p = page()
  const [props] = p.at('a', 10)
  for (const name of Object.keys(props)) props[name](p.event(['application/x-claude-code-session-rows']))
  assert.deepEqual(p.own, ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop'])
})

test('cancelling clears the line and ends the drag', () => {
  const p = page()
  const header = p.header('d')
  header.onDragStart(p.event([]))
  const [props, over] = p.at('a', 10)
  props.onDragOver(over)
  assert.equal(p.lines.size, 1)
  header.onDragEnd()
  assert.equal(p.lines.size, 0)
  props.onDrop(p.at('a', 10)[1])
  assert.equal(p.order(), 'abcd')
})
