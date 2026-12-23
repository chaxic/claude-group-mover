// Runs against scratch copies of every Claude Code version installed for VS Code.
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { applyPatch, removePatch, menuAdded, MENU_ANCHOR, UnsupportedError } = require('../patcher')

const NAMES = ['extension.js', 'webview/index.js']
const installed = path.join(os.homedir(), '.vscode', 'extensions')
const versions = fs.readdirSync(installed).filter(name => name.startsWith('anthropic.claude-code-'))
assert.ok(versions.length > 0, 'no installed Claude Code to test with')

function scratch(t, version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-mover-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'claude')
  const backup = path.join(dir, 'backup')
  fs.mkdirSync(path.join(root, 'webview'), { recursive: true })
  for (const name of NAMES) fs.copyFileSync(path.join(installed, version, name), path.join(root, name))
  // The installed copy may be patched already.
  removePatch(root, backup)
  return { root, backup }
}
const readAll = root => NAMES.map(name => fs.readFileSync(path.join(root, name)))

for (const version of versions) {
  test(`${version}: patches, parses, repeats safely and restores`, t => {
    const { root, backup } = scratch(t, version)
    const original = readAll(root)
    assert.equal(applyPatch(root, backup), true)
    const patched = readAll(root)
    patched.forEach((bytes, i) => assert.ok(bytes.length > original[i].length))
    assert.deepEqual(readAll(backup), original)

    const asModule = path.join(root, 'check.mjs')
    fs.copyFileSync(path.join(root, 'webview/index.js'), asModule)
    const check = spawnSync(process.execPath, ['--check', asModule], { encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr.slice(-500))

    assert.equal(applyPatch(root, backup), false)
    assert.deepEqual(readAll(root), patched)
    assert.deepEqual(removePatch(root, backup), { changed: true, matchesBackup: true })
    assert.deepEqual(readAll(root), original)
  })

  test(`${version}: upgrades the unmarked 0.2.0 patch and can still restore`, t => {
    const { root, backup } = scratch(t, version)
    const original = readAll(root)
    const [host, webview] = NAMES.map(name => path.join(root, name))
    const edit = (file, change) =>
      fs.writeFileSync(file, change(fs.readFileSync(file, 'latin1')), 'latin1')
    edit(host, s => s.replace('"moveUp","moveDown"', '$&,"moveTop","moveBottom"'))
    edit(webview, s => s.replace(MENU_ANCHOR, (entry, list, i) => entry + menuAdded(list, i)))
    assert.equal(applyPatch(root, backup), true)
    assert.deepEqual(readAll(backup), original)
    const text = fs.readFileSync(webview, 'latin1')
    assert.equal(text.split('command:"moveTop"').length, 2)
    assert.match(text, /__cgmSection\(/)
    assert.deepEqual(removePatch(root, backup), { changed: true, matchesBackup: true })
    assert.deepEqual(readAll(root), original)
  })

  test(`${version}: finishes a half-applied patch`, t => {
    const { root, backup } = scratch(t, version)
    const original = readAll(root)
    applyPatch(root, backup)
    const patched = readAll(root)
    fs.writeFileSync(path.join(root, NAMES[1]), original[1])
    assert.equal(applyPatch(root, backup), true)
    assert.deepEqual(readAll(root), patched)
    assert.deepEqual(readAll(backup), original)
  })

  test(`${version}: leaves both files alone when an anchor is missing or repeated`, t => {
    const { root, backup } = scratch(t, version)
    const file = path.join(root, 'webview/index.js')
    const source = fs.readFileSync(file, 'latin1')
    const entry = source.match(/\{label:"Move down",command:"moveDown",neighbor:[^}]+\}/)[0]
    for (const changed of [source.replace(entry, '{}'), source + entry]) {
      fs.writeFileSync(file, changed, 'latin1')
      const before = readAll(root)
      assert.throws(() => applyPatch(root, backup), UnsupportedError)
      assert.deepEqual(readAll(root), before)
      assert.equal(fs.existsSync(path.join(backup, 'extension.js')), false)
    }
  })

  test(`${version}: moves every group to the top and bottom`, t => {
    const { root } = scratch(t, version)
    // Claude's own reorder function, taken from its webview by its shape.
    const source = fs.readFileSync(path.join(root, 'webview/index.js'), 'utf8')
    const shape =
      /function [\w$]+\(([\w$]+),([\w$]+),([\w$]+)\)\{let [\w$]+=\1\.find\([^{}]{0,250}?\.toSpliced\([^{}]{0,40}\}/
    const reorder = new Function(`return ${source.match(shape)[0]}`)()
    const groups = ['a', 'b', 'c', 'd'].map(id => ({ id }))
    const Q = { grouped: groups.map(group => ({ group })) }
    const entries = new Function('Q', 'i', `return [${menuAdded('Q', 'i').slice(1)}]`)
    const run = i =>
      Object.fromEntries(
        entries(Q, i)
          .filter(({ neighbor }) => neighbor)
          .map(({ command, neighbor }) => [
            command,
            reorder(groups, groups[i].id, neighbor.group.id).map(({ id }) => id).join(''),
          ]),
      )
    assert.deepEqual(run(0), { moveBottom: 'bcda' })
    assert.deepEqual(run(1), { moveBottom: 'acdb' })
    assert.deepEqual(run(2), { moveTop: 'cabd' })
    assert.deepEqual(run(3), { moveTop: 'dabc' })
  })
}
