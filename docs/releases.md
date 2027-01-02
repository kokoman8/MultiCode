# Windows builds and signing

The [Windows workflow](../.github/workflows/windows.yml) runs on pull requests, pushes to main, version tags and manual dispatch. It uses a Windows runner, Node 24, locked dependencies, type checks, unit tests and the packaged Electron suite with stand-in CLIs. Download the installer and SHA256SUMS.txt from the successful run. Release tags require signing except for the explicitly unsigned v0.1.2, v0.1.3 and v0.1.4 builds. Workflow artifacts are for testing until a maintainer publishes a release.

## Configure a signing identity

The maintainer must supply a trusted Windows code-signing identity. The current workflow supports an exportable PFX where the issuer permits that use. Hardware-backed and cloud signing identities need a provider-specific integration. Do not copy a non-exportable key or upload it to a chat.

1. In GitHub Actions secrets, set `WIN_CSC_LINK` to the base64-encoded PFX and `WIN_CSC_KEY_PASSWORD` to its password. Protect release tags and review the workflow before granting access to the identity.
2. On a trusted Windows build PC, the same variables can be provided by a secret manager. Run `npm.cmd run dist:signed`. The build requires signing. See [electron-builder signing](https://www.electron.build/v26/docs/features/code-signing/).
3. CI verifies Authenticode on both the app and installer. Signing does not guarantee that Windows will suppress all warnings.

## Publish a version

1. Update package.json, package-lock.json and the changelog together. Push the reviewed commit to main.
2. Push a matching tag such as `v0.1.4`. Missing signing credentials, invalid signatures or test failures block the release artifact.
3. Review the tagged run. Attach the exact `MultiCode-Setup-<version>.exe` and `SHA256SUMS.txt` to a draft GitHub release. Compare the uploaded SHA-256 with the build output before marking it latest.
4. Test updating from a previous updater-enabled build on a disposable Windows profile. Version 0.1.1 and earlier require manual installation.

The app accepts a newer stable three-part version from kokoman8/MultiCode and checks the expected asset name, size and GitHub SHA-256 digest. The digest checks download integrity. It cannot independently authenticate the publisher if the repository itself is compromised. The updater does not enforce a particular Authenticode identity.
