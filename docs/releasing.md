# Making a release

For maintainers. A tag such as `v0.1.0` on `main` starts [release.yml](https://github.com/thubbard88/IcdDatabaseTool/blob/main/.github/workflows/release.yml):

| Job | What it does | It stops when |
|---|---|---|
| `check` | Compares the tag, the version, the lock file, the changelog and the commit | One of them does not agree, the commit is not on `main`, or the publisher is still `local` |
| `ci` | Everything a pull request has to pass, from a clean checkout with `npm ci`. It builds the package and tests that file | Any check fails |
| `assemble` | Holds the tested package against the commit, and writes the checksum and the release notes | The checksum, name, version, publisher, licences or pre-release mark differ |
| `publish` | Has GitHub sign the build provenance, checks it, and makes the GitHub release. A version 0.x is a prerelease | The tag has moved, the provenance is not for this commit, or there is a release for the tag already |
| `marketplace` | Publishes the same file to the Visual Studio Marketplace | Skipped until it is [switched on](#4-visual-studio-marketplace) |
| `open-vsx` | Publishes the same file to Open VSX | Does nothing until it has [a token](#5-open-vsx) |

Only `publish` may write to the repository, and it runs no code from the repository or from npm. Pull requests run `ci.yml`, which may only read and has no secrets.

## Each release

1. In a pull request, set the version in `package.json` and `package-lock.json` (`npm version <version> --no-git-tag-version` does both), and write what changed in `CHANGELOG.md` under `## <version>`. When the data format changes, bring [the table](install.md#data-formats) up to date.
2. Merge it, and wait for CI on `main`.
3. Rehearse: **Actions > Release > Run workflow** on `main`. This does everything but publish. The files and notes are under **Artifacts**, as `release`.
4. Tag that commit and push the tag:

   ```sh
   git switch main && git pull
   git tag v0.1.0 && git push origin v0.1.0
   ```

5. Approve the `release` environment when GitHub asks. Look at the release, then approve `marketplaces`.

If a job fails for a reason outside the repository, run the failed jobs again. If something in the repository has to change, do not move the tag: use the next version. A released file is never replaced, because people may have it already.

For 1.0.0, take `--pre-release` out of the `package` script. The release stops if this is forgotten.

## What only the owner can do, once

Nothing here has been done yet. Steps 1 to 3 are needed for the first release. 4 and 5 can come later.

### 1. Choose the publisher name

The publisher is part of the ID of the extension (`<publisher>.icd-workbench`) and cannot be changed later without everyone installing it anew.

1. Choose a name that is free on both the [Marketplace](https://marketplace.visualstudio.com/manage) and [Open VSX](https://open-vsx.org). Use lower case letters, digits and hyphens. On Open VSX the spelling has to match exactly.
2. Create the publisher on the Marketplace page with a Microsoft account, even if you publish there later. Its ID cannot be changed.
3. Put the name in `package.json` as `publisher`, in place of `local`.

An icon is optional: a PNG of at least 128 × 128 pixels, named by `icon` in `package.json`. It also has to be let into the package, in `.vscodeignore` and `scripts/checkPackage.mjs`.

### 2. Protect the release

In the settings of the repository on GitHub:

1. **Environments > New environment**, called `release`. Under **Required reviewers** add yourself. Under **Deployment branches and tags** choose **Selected branches and tags**, and add the tag rule `v*`.
2. The same again, called `marketplaces`.
3. **Rules > Rulesets > New tag ruleset** for `v*`: restrict creations, updates and deletions, with yourself on the bypass list.
4. **General > Releases**: turn on **release immutability**, so that a published release and its tag cannot be changed.

Do this before the first tag. GitHub makes an environment that is missing by itself, without any protection.

Build provenance needs no account or setting while the repository is public.

### 3. The first tag

Follow [Each release](#each-release) with 0.1.0, once the beta conditions in [#193](https://github.com/thubbard88/IcdDatabaseTool/issues/193) are met. Then install the released file on a computer without Node, and open a project.

### 4. Visual Studio Marketplace

There is no token to keep. The Marketplace trusts this workflow by its name (trusted publishing). Microsoft retires the tokens that worked for all organisations on 27 January 2027.

1. On the [publisher page](https://marketplace.visualstudio.com/manage), open the publisher, then **Trusted Publishing > Create**. Owner `thubbard88`, repository `IcdDatabaseTool`, workflow `release.yml`, environment `marketplaces`.
2. On GitHub, **Settings > Secrets and variables > Actions > Variables**: add the repository variable `MARKETPLACE` with the value `on`.

Microsoft's pages do not say whether the very first version of an extension can be published this way. If the job is refused, upload the `.vsix` of the GitHub release by hand on the publisher page. Later versions then go through the workflow.

### 5. Open VSX

Positron and other editors that are not from Microsoft install from here.

1. Make an account at [accounts.eclipse.org](https://accounts.eclipse.org), with your GitHub user name in it.
2. Log in to [open-vsx.org](https://open-vsx.org) with GitHub. In the settings choose **Log in with Eclipse**, then read and accept the Publisher Agreement.
3. Under **Access Tokens**, make a token. It is shown only once.
4. In a checkout of this repository after `npm ci`, create the namespace. Its name is the publisher:

   ```sh
   OVSX_PAT=<token> npx ovsx create-namespace <publisher>
   ```

5. To be the only one who can publish there, [claim the namespace](https://github.com/eclipse/openvsx/wiki/Namespace-Access) with an issue at Open VSX.
6. On GitHub, open the environment `marketplaces` and add the secret `OVSX_PAT` with the token. Put it in the environment and not in the repository, so that no other workflow can read it.

Open VSX has trusted publishing too, but only for an extension that is there already.

### A release from before 4 or 5 was ready

Publish its file by hand: upload the `.vsix` of the GitHub release on the publisher page of the Marketplace, or run `OVSX_PAT=<token> npx ovsx publish <file>`. From the next version on, the workflow does it.
