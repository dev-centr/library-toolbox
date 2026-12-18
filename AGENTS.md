# Library Toolbox: agent notes

A desktop app, CLn, and loopback APn for browsing a catalog of libraries by ecosystem and shelf. A front end for PackageHub. Spec: `docs/modules/ROOT/pages/spec.adoc`.

- **Engine owns everything.** The D engine (`source/`) owns the catalog and `saved.json`. The CLn, the Tauri window (`desktop/`), and agents are thin clients over loopback HTTP (`docs/modules/ROOT/pages/api-v1.adoc`). Closing a client stops nothing. The Un never talks to the engine except through the Rust `api` relay.
- **Catalog providers.** `seed` (embedded `catalog/seed.kdl`), `user` (`<state>/catalogs/*.kdl`), and the planned `packagehub`. Sample data in the seed comes from each package's own npm metadata; do not invent descriptions.
- **Copy-only installs.** The app builds and copies install commands; it never runs one without an explicit, confirmed action.
- **Help:** `help.kdl` is the only help text (ProHelp).
- **Dependencies from DUB or the package manager, never local paths.**
- **Tests:** `dub test --compiler=ldc2` and `tests/smoke.ps1` (private state dir and port).
- **Release:** nothing is created, pushed, tagged, or published without the owner. Version stamp: `scripts/stamp-version.ps1`. Payload: `scripts/build-payload.ps1`. Installer: Ibex (`packaging/installer.kdl`, built by `scripts/build-installer.ps1`; Ibex uses the folder holding installer.kdl as the payload root).
- **Docs:** Antora component in `docs/`. The changelog lives there; root `CHANGELOG.adoc` is a pointer. Reports go in `changelog-details/history/`.
- **Line endings:** UTF-8, no BOM, LF.