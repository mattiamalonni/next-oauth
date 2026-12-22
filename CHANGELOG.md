# Changelog

All packages are released together, with the same version, and follow [semantic versioning](https://semver.org).

## 1.0.0

A complete redesign, incompatible with 0.9. See the documentation of each package.

- **`nica` now does everything**, on any server: login, callback, logout and sessions, from a single `createNica()` and a standard `Request` → `Response` handler. The OAuth flow alone is available as `createOAuthClient()`.
- **`nica-next` is a thin layer** over `nica`: one catch-all route instead of handwritten ones, and `getSession()` everywhere.
- **`nica-react` works with `nica`** without configuration, and adds `isLoading`, `error`, `refresh` and `logout`. Supports React 18.
- Providers are functions, such as `github({ clientId, clientSecret })`. The new `oidc()` configures any OpenID Connect provider from its issuer.
- New: account linking, session validation and renewal, `returnTo`, secret rotation, token refresh, verified emails, error pages and choice of what the browser can see of a session.
- Removed: the `"signed"` strategy, `sign()`, `verify()` and `peek()`.

### Security fixes

These problems affect earlier versions:

- With `strategy: "signed"`, anyone could use the cookie of a login in progress as a valid session.
- Users whose profile had no id shared the same identity, `"undefined"`.

### Bug fixes

- `nica` could not be imported in Node.js without a bundler.
- Logins with Slack and X failed, because of wrong endpoints and authentication. Microsoft lacked a permission.
- PKCE was used with providers that do not support it.
- Errors that providers report with a 200 status were ignored.
- The logout did not delete cookies with a custom domain or path.
