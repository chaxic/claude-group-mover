# Claude Group Mover

Lets you drag and drop session groups in Claude Code's Session Manager, and adds **Move to Top** and **Move to Bottom** to their right-click menu.

Unofficial. It edits two files of the installed Claude Code extension (`extension.js` and `webview/index.js`), because Claude Code offers no way for other extensions to reorder groups.

## Use

1. Click **Set Up Group Mover** in the status bar (bottom right), or the tools icon at the top of Claude Code's Sessions panel.
2. Click **Reload to Finish** in the same place. This may interrupt running Claude sessions.
3. Drag a group by its header. A line shows where it will land.
4. Or right-click a group header. An item is hidden when **Move up** or **Move down** would do the same thing.

After a Claude Code update, the patch is applied again automatically and you are asked to reload once more. If the new version has changed too much, Claude Code is left untouched and you get a message.

## Remove

Run **Claude Group Mover: Remove Patch** from the Command Palette *before* uninstalling this extension. Uninstalling alone leaves the patch in place until Claude Code next updates. Reinstalling Claude Code also clears it.

Remove the patch before reporting a Claude Code bug.

## Develop

- `npm test` tests against copies of the Claude Code versions installed in `~/.vscode/extensions`.
- `npx @vscode/vsce package --allow-missing-repository` builds the `.vsix`.

## License

[MIT](LICENSE)
