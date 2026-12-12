# AGENTS.md

Most conventions are enforced by `pnpm verify`, ESLint, Prettier, `tsconfig`,
or a test named after the rule. Judgment calls no check can make are below;
`CONTRIBUTING.md` has the rest.

## Before you call it done

```bash
pnpm verify
```

That runs CI's verify steps in CI's order, except
`node scripts/check-public-build.mjs`: it needs a credential-free clean
checkout, so only CI runs it. A test
(`scripts/__tests__/verify-parity.test.mjs`) fails if the lists drift, so do
not keep a second one anywhere.

## Things a green build will not tell you

**The credential boundary is structural.** The content script runs in every
page the user opens, so a key it can reach is a key in every page.
`src/shared/env-credentials.generated.ts` may be imported only by the worker
and the extension's own pages; `src/shared/app-config.ts` is the content
script's door and must never reach the credential half. The same bug in a
different shape: importing `@/stores/config-v2` from a content script, whose
persist middleware deobfuscates the key at module evaluation. The gate is in
`check-release-consistency.mjs` and needs the injected module to exist, which
is why `--source-only` runs after injection.

**The content script's size is a page-load cost, not a build metric.**
`dist/content.js` has a 200 KB budget. The pre-build consistency check cannot
measure it (no `dist/` yet) and deliberately passes; only the post-build call
and `pnpm release:check` are real. Two regressions were already caught by it,
both from `manualChunks` lumping React and ReactDOM together — that is why the
vendor chunks are separate and pinned by a test.

**Store material is evidence, not decoration.** The demo pages must have their
dialogue burned into the pixels: the extension sends the image to a vision
model, so lettering drawn in HTML is invisible to it and the demo would show
Japanese with a translation floating beside it. The 16-pixel icon is the one
that matters most — Chrome draws it at sixteen CSS pixels, so it carries only
a silhouette and the character starts at 32.

**Publishing has no create-item endpoint.** The listing is created once in the
dashboard; the API covers upload, publish and status after that. The package is
unpacked and scanned before upload, and `publishType`/rollout travel in the
request body, so what happens to a version is decided by the command rather
than by whatever the dashboard last saved.

**Prefer deleting a rule to writing one down.** If a convention can be
checked, put it in `scripts/__tests__/` and drop the paragraph. Two examples
already live there: the repository's directory shape, and the vendor-chunk
split.

**Naming.** Components, their files and types are PascalCase; functions,
variables and selectors are camelCase (`use` prefix for hooks); constants and
enum values are UPPER_SNAKE_CASE.

**State.** Subscribe to a slice, never the whole store:
`useAppConfigStore(state => state.enabled)`. Selectorless calls re-render on
every change.
