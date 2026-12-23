// Runs the real extension against a stand-in for the VS Code API and a tiny fake Claude Code.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const Module = require('module')
const os = require('os')
const path = require('path')

const HOST = 'var L=["moveUp","moveDown"];'
// The shapes the patch looks for, in as little code as possible.
const WEBVIEW =
  'function qt(J,We){if(!H||!U)return;let yt=U,Hn=Qr.grouped.findIndex(f),hr=[{label:"Move down",command:"moveDown",neighbor:Qr.grouped[Hn+1]}].map(()=>({onSelect:()=>{let X=ji.current;if(!X)return;let z=R(X,We.id,Ds.group.id);if(z!==X)yt(z)}}))}' +
  'w("div",{...ka===J.id?void 0:Vd({kind:"group",groupId:J.id}),children:[d(xwe,{name:J.name,x:1})]})'
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

function launch(t, { host = HOST, stored = {}, answer } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-mover-ui-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'webview'))
  fs.writeFileSync(path.join(dir, 'extension.js'), host)
  fs.writeFileSync(path.join(dir, 'webview/index.js'), WEBVIEW)
  const state = { ...stored }
  const ui = { step: undefined, reloads: 0, dir, state, commands: {} }
  ui.button = { shown: false, show() { this.shown = true }, hide() { this.shown = false } }
  const message = async (_text, ...choices) => choices.find(choice => choice === answer)
  const vscode = {
    StatusBarAlignment: { Right: 2 },
    extensions: {
      getExtension: () => ({ extensionPath: dir, packageJSON: { version: '1.0.0' } }),
    },
    window: {
      createStatusBarItem: () => ui.button,
      showInformationMessage: message,
      showWarningMessage: message,
      showErrorMessage: message,
    },
    commands: {
      registerCommand: (id, run) => ((ui.commands[id] = run), {}),
      getCommands: async () => Object.keys(ui.commands),
      executeCommand: async (id, key, value) => {
        if (id === 'setContext') ui.step = value
        if (id === 'workbench.action.reloadWindow') ui.reloads++
      },
    },
  }
  const load = Module._load
  Module._load = (id, ...rest) => (id === 'vscode' ? vscode : load(id, ...rest))
  delete require.cache[require.resolve('../extension')]
  try {
    require('../extension').activate({
      subscriptions: [],
      globalStorageUri: { fsPath: path.join(dir, 'storage') },
      globalState: { get: key => state[key], update: async (key, value) => void (state[key] = value) },
    })
  } finally {
    Module._load = load
  }
  ui.click = () => ui.commands[ui.button.command]()
  return ui
}

test('the button sets up, then reloads, and removal restores the files', async t => {
  const ui = launch(t)
  await settle()
  assert.equal(ui.step, 'setup')
  assert.equal(ui.button.shown, true)
  await ui.click()
  assert.equal(ui.step, 'reload')
  assert.equal(ui.button.shown, true)
  assert.match(fs.readFileSync(path.join(ui.dir, 'extension.js'), 'utf8'), /"moveTop"/)
  await ui.click()
  assert.equal(ui.reloads, 1)
  await ui.commands['claudeGroupMover.remove']()
  assert.equal(fs.readFileSync(path.join(ui.dir, 'extension.js'), 'utf8'), HOST)
  assert.equal(ui.state.enabled, false)
})

test('an update is patched again without a click', async t => {
  const ui = launch(t, { stored: { enabled: true } })
  await settle()
  assert.equal(ui.step, 'reload')
})

test('declining hides the status bar button but keeps the panel button', async t => {
  const ui = launch(t, { answer: 'Never' })
  await settle()
  assert.equal(ui.step, 'setup')
  assert.equal(ui.button.shown, false)
})

test('nothing is offered for a version that cannot be patched', async t => {
  const ui = launch(t, { host: 'var L=[];', stored: { enabled: false } })
  await settle()
  assert.equal(ui.step, 'done')
  assert.equal(ui.button.shown, false)
})
