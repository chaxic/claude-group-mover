const path = require('path')
const vscode = require('vscode')
const { applyPatch, isPatched, removePatch, UnsupportedError } = require('./patcher')

const ENABLED = 'enabled'
const REPORTED = 'reportedUnsupportedVersion'

const findClaude = () => vscode.extensions.getExtension('anthropic.claude-code')

const reload = () => vscode.commands.executeCommand('workbench.action.reloadWindow')

async function offerReload(message) {
  const choice = await vscode.window.showInformationMessage(
    `${message} Reload the window to finish. Reloading may interrupt running Claude sessions.`,
    'Reload Window',
  )
  if (choice) await reload()
}

function activate(context) {
  const { globalState, globalStorageUri, subscriptions } = context
  const backupDir = claude =>
    path.join(globalStorageUri.fsPath, 'backups', claude.packageJSON.version)

  const button = vscode.window.createStatusBarItem(
    'claudeGroupMover.setup',
    vscode.StatusBarAlignment.Right,
    1000,
  )
  button.name = 'Claude Group Mover'
  let reloadNeeded = false

  function needsSetup() {
    const claude = findClaude()
    if (!claude) return false
    try {
      return !isPatched(claude.extensionPath)
    } catch {
      // Setup cannot work with this version, so do not offer it.
      return false
    }
  }

  /** Shows the buttons for whichever step is left, or hides them. */
  async function showNextStep() {
    const step = reloadNeeded ? 'reload' : needsSetup() ? 'setup' : 'done'
    if (step === 'reload') {
      button.text = '$(refresh) Reload to Finish'
      button.tooltip = 'Claude Group Mover: reload the window. This may interrupt running Claude sessions.'
      button.command = 'claudeGroupMover.reload'
    } else {
      button.text = '$(tools) Set Up Group Mover'
      button.tooltip =
        'Drag and drop Claude session groups, or move them to the top or bottom. Unofficial: edits two files of the installed Claude Code extension and keeps a backup.'
      button.command = 'claudeGroupMover.apply'
    }
    // After "Never" or Remove Patch, only the button in the Sessions panel stays.
    if (step === 'reload' || (step === 'setup' && globalState.get(ENABLED) !== false)) button.show()
    else button.hide()
    await vscode.commands.executeCommand('setContext', 'claudeGroupMover.step', step)
  }

  async function apply({ quiet }) {
    const claude = findClaude()
    if (!claude) {
      if (!quiet) vscode.window.showWarningMessage('The Claude Code extension was not found.')
      return
    }
    const { version } = claude.packageJSON
    let changed
    try {
      changed = applyPatch(claude.extensionPath, backupDir(claude))
    } catch (error) {
      if (quiet && globalState.get(REPORTED) === version) return
      await globalState.update(REPORTED, version)
      const reason =
        error instanceof UnsupportedError
          ? `Claude Code ${version} is not supported by this patch.`
          : 'The patch could not be applied.'
      vscode.window.showWarningMessage(`${reason} ${error.message}`)
      return
    }
    await globalState.update(ENABLED, true)
    if (changed) reloadNeeded = true
    await showNextStep()
    if (changed) await offerReload('Claude Code session groups can now be dragged into order.')
    else if (!quiet) {
      vscode.window.showInformationMessage(
        'The patch is already in place. If the menu items are missing, reload the window.',
      )
    }
  }

  async function remove() {
    // First, so that no window patches again.
    await globalState.update(ENABLED, false)
    const claude = findClaude()
    if (!claude) return
    try {
      const { changed, matchesBackup } = removePatch(claude.extensionPath, backupDir(claude))
      if (changed) reloadNeeded = true
      await showNextStep()
      if (!changed) vscode.window.showInformationMessage('Claude Code is not patched.')
      else if (matchesBackup) await offerReload('The original Claude Code files were restored.')
      else {
        await offerReload(
          'The patch was removed, but the files differ from the backup, so something else may have changed them.',
        )
      }
    } catch (error) {
      vscode.window.showErrorMessage(
        `The patch could not be removed. Reinstalling Claude Code clears it. ${error.message}`,
      )
    }
  }

  async function start() {
    await showNextStep()
    const enabled = globalState.get(ENABLED)
    if (enabled) return apply({ quiet: true })
    if (enabled === false || !findClaude()) return
    const choice = await vscode.window.showInformationMessage(
      'Claude Group Mover lets you drag session groups into order by editing two files of the installed Claude Code extension. This is unofficial. It keeps a backup and patches again after Claude Code updates.',
      'Set Up',
      'Never',
    )
    if (choice === 'Set Up') await apply({ quiet: false })
    else if (choice === 'Never') {
      await globalState.update(ENABLED, false)
      await showNextStep()
    }
  }

  const forward = command =>
    vscode.commands.registerCommand(`claudeGroupMover.${command}`, async menuContext => {
      const target = `claude-vscode.sessionList.${command}`
      if (!(await vscode.commands.getCommands(true)).includes(target)) {
        await offerReload('Claude Code has not loaded the new menu commands yet.')
        return
      }
      await vscode.commands.executeCommand(target, menuContext)
    })

  subscriptions.push(
    button,
    vscode.commands.registerCommand('claudeGroupMover.reload', reload),
    vscode.commands.registerCommand('claudeGroupMover.apply', () => apply({ quiet: false })),
    vscode.commands.registerCommand('claudeGroupMover.remove', remove),
    forward('moveTop'),
    forward('moveBottom'),
  )
  // Not awaited: activation should not wait for an answer to a message.
  start().catch(error => console.error('Claude Group Mover:', error))
}

module.exports = { activate }
