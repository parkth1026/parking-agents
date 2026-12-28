# Third-Party Notices

This repository distributes original code and skills under the root [MIT License](./LICENSE), alongside upstream third-party skill packages and vendored CLI helpers governed by their respective upstream licenses.

## Copyleft Exclusion Policy for Public Share Bundles (`AGPL-3.0`)

Public MIT share bundles built by `scripts/build-share-bundle.mjs` (`pskills pack`) enforce strict license separation via [`config/public-release.json`](./config/public-release.json):

- **`guizang-ppt-skill`** (`https://github.com/op7418/guizang-ppt-skill`, licensed under **`AGPL-3.0`**) and raw upstream archives under `third-party/upstream/` are listed in `excludedCopyleftPaths` and **excluded from all public MIT share bundles** (verified automatically by `scripts/check-public-sanitization.mjs --check-license`).
- Users who wish to use `guizang-ppt-skill` may install it directly from its upstream repository into user space via `pskills add op7418/guizang-ppt-skill` (and the remaining tracked copy is slated for Tier-1 fetch migration under Issue `#265`).

## Vendored Runtime Helpers

| Component | Source | License | Location |
| --- | --- | --- | --- |
| `@clack/prompts` (frozen TUI bundle) | `https://github.com/bombshell-dev/clack` | MIT | `scripts/vendor/clack-prompts.mjs` |

## Upstream Third-Party Skill Sources (`config/upstream-skills.json`)

Each synchronized upstream skill directory under `skills/third-party/<source>/` retains its upstream `LICENSE` / `UPSTREAM.md` metadata:

| Source ID | Upstream Repository | License | Public Share Bundle Status |
| --- | --- | --- | --- |
| `mattpocock-skills` | `https://github.com/mattpocock/skills` | MIT | Included |
| `ui-ux-pro-max-skill` | `https://github.com/nextlevelbuilder/ui-ux-pro-max-skill` | MIT | Included |
| `nuwa-skill` | `https://github.com/alchaincyf/nuwa-skill` | MIT | Included |
| `diagram-design` | `https://github.com/cathrynlavery/diagram-design` | MIT | Included |
| `playwright-cli` | `https://github.com/microsoft/playwright-cli` | Apache-2.0 | Included |
| `shadcn` | `https://github.com/shadcn-ui/ui` | MIT | Included |
| `modern-web-guidance` | `https://github.com/GoogleChrome/modern-web-guidance` | Apache-2.0 | Included |
| `humanizer-zh` | `https://github.com/op7418/Humanizer-zh` | MIT | Included |
| `gh` | `https://github.com/cli/cli` | MIT | Included |
| `drawio-mcp` | `https://github.com/jgraph/drawio-mcp` | Apache-2.0 | Included |
| `react-doctor` | `https://github.com/millionco/react-doctor` | Modified MIT (Million Software, Inc.) | Included |
| `anti-ai-writing-kit-zh` | `https://github.com/evelynyaxueke/anti-ai-writing-kit-zh` | MIT | Included |
| `ssh-easy-link` | `https://github.com/parkth1026/ssh-easy-link` | MIT | Included |
| `guizang-ppt-skill` | `https://github.com/op7418/guizang-ppt-skill` | AGPL-3.0 | **Excluded** (`config/public-release.json`) |
| `weknora` | `https://github.com/Tencent/WeKnora` | MIT | Included |
