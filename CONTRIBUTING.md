# Contributing

Requires Node.js 22.12 or later.

```bash
npm install
npm test                # unit tests
npm run typecheck
npm run format
npm run build
npm run check:packages  # checks the build output as a consumer sees it
npm run test:e2e        # logs in to a real Next.js app: add 15 or 16 to choose the version
```

Relative imports need the `.js` extension, even in TypeScript files: without it the published packages do not load in Node.js.

## Releasing

All packages share the version of the root `package.json`.

1. Describe the changes in `CHANGELOG.md` and commit.
2. Run `npm version <patch|minor|major|prerelease>`: it updates every package, commits and creates the tag.
3. Run `git push --follow-tags`.
4. Create a GitHub release from the tag. The `publish.yml` workflow runs the checks and publishes to npm. Prereleases get the `next` tag, so `npm install` keeps choosing the latest stable version.
