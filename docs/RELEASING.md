# Versions and releases

The Windows app, the website and the database format each have a version in
[`versions.json`](../versions.json). Nobody creates a tag or uploads a file by hand.

To release, raise the number in a pull request, and add `release-notes/<component>/<version>.md`.
The same notes appear in the app. After merging, [`release.yml`](../.github/workflows/release.yml):

1. finds the versions that have no tag yet, and checks their notes;
2. runs all tests, and builds the website and the installer that those tests use;
3. updates the access rules and the website in Firebase;
4. tags that exact commit, such as `windows-v0.2.0`, `web-v0.2.0` or `database-v2`, and publishes the
   GitHub release with its notes and installer.

A failure at any step stops the ones after it, so nothing is tagged. Fix the cause and merge again,
or re-run the failed jobs. A version that has a tag is never released again, and a number lower than
a released one fails the tests.

## How the apps notice a release

- The website reads `version.json`, which its own build publishes, and offers to load again.
- The Windows app asks GitHub for the latest release, so only a Windows release may be marked as
  latest. It downloads the file ending in `-setup.exe`, compares it with the SHA-256 checksum that
  GitHub shows for it, and runs it. No signing key is involved: whoever can publish a release here
  can update the app.

The installer finds an installation by the name of the app. The app was renamed after 0.9.62, so
`installer-hooks.nsh` looks for the former name too. On GitHub, `scripts/test-windows-update.ps1` tests updates
from 0.1.0, 0.9.62 and the latest release.

## Rehearse a release

Push a branch whose name starts with `release-trial/`. It does the same without step 3, and its tags
start with `trial-` and are marked as pre-releases. Delete them afterwards.
