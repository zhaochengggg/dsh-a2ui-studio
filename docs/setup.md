# Setup and maintenance

DSH A2UI Studio keeps the installation ID `dsh-control-studio`. Existing installations do not need migration for the display-name change.

[Overview](../README.md) · [完整中文说明](setup.zh-CN.md)

Verified on Linux (DSH `0.2.1-alpha.1` and `0.2.1-rc.2`) and Windows Desktop Beta `2.0.18-beta.1` (DSH `0.2.1-rc.2`, Node `24.21.0`). See [Windows setup and limits](windows.md). Node `22.13` is the API minimum, not a tested configuration. Newer DSH releases are not automatically compatible.

Release `0.3.6` supports DSH `>=0.2.1-alpha.1 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0 || >=0.4.0-alpha.1 <0.5.0-0`. Release `0.3.4` covers the 0.2 line only. See the [runtime matrix](compatibility.md). Upgrade the bundle in the existing profile; no machine, SSH, or app-card data migration is required.

Follow the [download, checksum, and installation steps](../README.md#install). Run as the user who runs DSH, using the intended profile. SSH checks require `ssh`, `ssh-keyscan`, and `ssh-keygen`; optional libvirt observation requires `virsh`.

`--allow-build=esbuild` permits that dependency's installation script for the extension builder, not arbitrary dependency scripts. The command was verified with pnpm 11. For older pnpm, follow its instructions to approve esbuild in the profile and retry. Review the package source before allowing scripts.

Use the release `.tgz`, not GitHub's source archive. npm distribution is not currently provided.

## Installing from Git

Some DSH markets install a pinned Git commit rather than the release archive. Git commits through the `v0.3.5` tag lack the `prepare` build hook: use the prebuilt release asset for those versions. A successful package download alone does not mean the plugin can load.

For newer commits with `prepare`, pnpm builds the plugin during installation. Review the source first. If DSH asks for build approval, approve only the exact trusted plugin source and commit shown by pnpm, and `esbuild` if required, then retry. This runs code on the host. If you prefer not to build from source, use the release package above. See [DSH's packaging guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md).

## Card generation

Select **Settings → 计算机 → 卡片生成模式**. Automatic (default) arranges readings, alerts, live lists and controls by priority; Free lets the agent compose components directly. Switching modes does not rewrite published cards or change permissions.

To edit Automatic v2 cards, both host and client must load the v0.3.6 plugin. Restart DSH after upgrading, then fully reload any open Web clients or restart the desktop app. Existing v1 cards remain supported.

## Execution permissions

Local command execution is not authorized by default. If needed, add your own directory allowlist to the profile's `cordis.patch.yml`:

```yaml
- id: machine-apps
  name: dsh-control-studio
  config:
    appCards:
      hostRoots:
        - /srv/workspace
```

Replace the sample path. DSH replaces config for a matching row; preserve other required fields when editing existing configuration. Remote operations use registered SSH identities. Card execution permissions still require human approval; publishing a visual layout is not a blanket execution grant.

## Data and upgrades

Default root: `DSH_HOME`, or `~/.dsh` when unset.

| Path | Contents |
| --- | --- |
| `machines/` | Machine JSON, notes, history |
| `machine-mgmt/ssh/` | SSH config and known_hosts; a stable data path, not an old plugin dependency |
| `app-cards/` | Declarations, revisions, SQLite index, receipts, dynamic extensions |

Overrides: `dataRoot`, `machineRoot`, `sshDir`, `appCards.dataPath`.

Before upgrading, stop DSH and back up these data directories. Install the new package in the same profile, restart, and refresh the browser. Removal keeps data:

```sh
dsh plugin --profile web remove dsh-control-studio
```

## Development

```sh
npm ci
npm run build
npm test
npm run test:apps
npm pack
```

`machines/` and `apps/` are internal modules of one plugin. `shared/` holds common UI. The prebuilt package includes runtime output and skills. The extension controller is `apps/lib/extensionctl.js`; a sample lives in `apps/examples/extensions/range/`. Supported card extensions can be built without modifying or restarting the host plugin; follow the bundled extension skill for validation and activation.
