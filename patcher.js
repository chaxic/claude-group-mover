// Patch and restore logic. No `vscode` import, so it can be tested with plain Node.
const { createHash } = require('crypto')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

/** Claude's code does not look the way the patch expects. Nothing was written. */
class UnsupportedError extends Error {}

// Every added piece sits between these, so that any version of the patch can be taken out.
const OPEN = '/*claude-group-mover*/'
const CLOSE = '/*claude-group-mover-end*/'
const MARKED = /\/\*claude-group-mover\*\/[^]*?\/\*claude-group-mover-end\*\//g

const DRAG_CODE = fs.readFileSync(path.join(__dirname, 'drag.js'), 'utf8')

const HOST_ANCHOR = /"moveUp","moveDown"/g
const HOST_ADDED = ',"moveTop","moveBottom"'

// The captured groups below are minified names, which differ between Claude Code versions.
// 1: grouped list, 2: index of the group.
const MENU_ANCHOR =
  /\{label:"Move down",command:"moveDown",neighbor:([\w$]+)\.grouped\[([\w$]+)\+1\]\}/g
// 1: function that saves the groups, 2: its alias in the menu code.
const SAVE_ANCHOR =
  /\{if\(![\w$]+\|\|!([\w$]+)\)return;let ([\w$]+)=\1,[\w$]+=[\w$]+\.grouped\.findIndex/g
// 2: ref to the current groups, 4: the alias above.
const MOVE_ANCHOR =
  /onSelect:\(\)=>\{let ([\w$]+)=([\w$]+)\.current;if\(!\1\)return;let ([\w$]+)=[\w$]+\(\1,[\w$]+\.id,[\w$]+\.group\.id\);if\(\3!==\1\)([\w$]+)\(\3\)\}/g
// 2: id of the group being renamed, 3: the group, 4: Claude's drop props, 5: up to the header's props.
const SECTION_ANCHOR =
  /(\.\.\.([\w$]+)===([\w$]+)\.id\?void 0:)([\w$]+\(\{kind:"group",groupId:\3\.id\}\))(,children:\[[\w$]+\([\w$]+,\{)name:\3\.name,/g

const menuAdded = (list, index) =>
  `,{label:"Move to top",command:"moveTop",neighbor:${index}>1?${list}.grouped[0]:void 0}` +
  `,{label:"Move to bottom",command:"moveBottom",neighbor:${index}<${list}.grouped.length-2?${list}.grouped[${list}.grouped.length-1]:void 0}`

function findOnce(source, anchor, what) {
  const found = [...source.matchAll(anchor)]
  if (found.length !== 1) throw new UnsupportedError(`${what} was not found exactly once.`)
  return found[0]
}
const endOf = match => match.index + match[0].length

function hostAdditions(source) {
  const list = findOnce(source, HOST_ANCHOR, 'The menu command list')
  return [{ at: endOf(list), text: HOST_ADDED }]
}

function webviewAdditions(source) {
  const menu = findOnce(source, MENU_ANCHOR, 'The group menu')
  const [, save, alias] = findOnce(source, SAVE_ANCHOR, 'The code that saves groups')
  const move = findOnce(source, MOVE_ANCHOR, 'The code that moves groups')
  if (move[4] !== alias) throw new UnsupportedError('The code that saves groups has changed.')
  const section = findOnce(source, SECTION_ANCHOR, 'The group list')
  const [, condition, renaming, group, dropProps, upToHeader] = section
  const drop = section.index + condition.length
  const afterDrop = drop + dropProps.length
  return [
    { at: endOf(menu), text: menuAdded(menu[1], menu[2]) },
    { at: drop, text: '__cgmSection(' },
    { at: afterDrop, text: `,${group}.id,${move[2]},${save})` },
    {
      at: afterDrop + upToHeader.length,
      text: `drop:${renaming}===${group}.id?void 0:__cgmHeader(${group}.id),`,
    },
    { at: source.length, text: `\n${DRAG_CODE}` },
  ]
}

const TARGETS = [
  { name: 'extension.js', additions: hostAdditions, isScript: true },
  { name: 'webview/index.js', additions: webviewAdditions, isScript: false },
]

function stripPatch(source) {
  const text = source.replace(MARKED, '')
  // Versions before 0.3.0 did not mark what they added.
  const [menu] = text.matchAll(MENU_ANCHOR)
  return text
    .replace(`"moveUp","moveDown"${HOST_ADDED}`, '"moveUp","moveDown"')
    .replace(menu ? menu[0] + menuAdded(menu[1], menu[2]) : '', () => (menu ? menu[0] : ''))
}

function addPatch(source, additions) {
  const original = stripPatch(source)
  if (original.includes('"moveTop"') || original.includes('"moveBottom"')) {
    throw new UnsupportedError('Claude Code already has its own code for these commands.')
  }
  // From the end, so that earlier positions stay right.
  return additions(original)
    .sort((a, b) => b.at - a.at)
    .reduce(
      (text, { at, text: added }) => text.slice(0, at) + OPEN + added + CLOSE + text.slice(at),
      original,
    )
}

// latin1 maps every byte to one character, so untouched bytes survive exactly.
const read = file => fs.readFileSync(file, 'latin1')
const sha256 = text => createHash('sha256').update(text, 'latin1').digest('hex')

function writeWhole(file, text) {
  const unfinished = `${file}.${process.pid}.groupmover`
  try {
    fs.writeFileSync(unfinished, text, 'latin1')
    fs.renameSync(unfinished, file)
  } finally {
    fs.rmSync(unfinished, { force: true })
  }
}

/** Writes every change, or puts back the ones already written. */
function writeAll(changes) {
  const written = []
  try {
    for (const change of changes) {
      writeWhole(change.file, change.after)
      written.push(change)
    }
  } catch (error) {
    for (const { file, before } of written) writeWhole(file, before)
    throw error
  }
}

function plan(root, transform) {
  return TARGETS.map(target => {
    const file = path.join(root, target.name)
    const before = read(file)
    return { ...target, file, before, after: transform(before, target.additions) }
  }).filter(({ before, after }) => before !== after)
}

/** Throws UnsupportedError if this version cannot be patched. */
const isPatched = root => plan(root, addPatch).length === 0

/** Returns whether anything changed. */
function applyPatch(root, backupDir) {
  const changes = plan(root, addPatch)
  for (const { after, file, isScript } of changes) {
    if (!isScript) continue
    // Compiles without running.
    new vm.Script(`(function(exports,require,module,__filename,__dirname){${after}\n})`, {
      filename: file,
    })
  }
  for (const { name, before } of changes) {
    // An older version of the patch may be in place.
    const original = stripPatch(before)
    const copy = path.join(backupDir, name)
    fs.mkdirSync(path.dirname(copy), { recursive: true })
    writeWhole(copy, original)
    writeWhole(`${copy}.sha256`, sha256(original))
  }
  writeAll(changes)
  return changes.length > 0
}

/**
 * Takes out only what was added. `matchesBackup` is false if a restored file differs
 * from its backup, which means something else edited it too.
 */
function removePatch(root, backupDir) {
  const changes = plan(root, stripPatch)
  writeAll(changes)
  const matchesBackup = changes.every(({ name, after }) => {
    try {
      return read(path.join(backupDir, `${name}.sha256`)) === sha256(after)
    } catch {
      return false
    }
  })
  return { changed: changes.length > 0, matchesBackup }
}

module.exports = { applyPatch, isPatched, removePatch, menuAdded, MENU_ANCHOR, UnsupportedError }
