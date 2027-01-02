# Installation, upgrade and going back

ICD Workbench is a beta, for evaluation. It is not certified or qualified for any use: check by other means every result that a decision rests on.

## Install

You need VS Code 1.85.0 or later. Node, npm and a copy of this repository are not needed.

1. Open the [releases](https://github.com/thubbard88/IcdDatabaseTool/releases) and pick a version. Until the first one is there, [build the package yourself](https://github.com/thubbard88/IcdDatabaseTool#install-it).
2. Under **Assets**, download `icd-workbench-<version>.vsix`.
3. In VS Code, run **Extensions: Install from VSIX...** from the Command Palette and pick the file. Or, in a terminal: `code --install-extension icd-workbench-<version>.vsix`
4. Click the **ICD Workbench** icon in the activity bar.

A release on GitHub does not update itself, and the workbench does not tell you about a new one.

If you installed a package that you built before the first release, uninstall that one first. Its ID starts with `local.`, so the editor takes the two for different extensions. Your project and settings stay. The password of a database has to be entered once more, and what you pinned in the side bar is gone.

### Check the download

Each release has these files:

| File | What it is |
|---|---|
| `icd-workbench-<version>.vsix` | The extension |
| `icd-workbench-<version>.vsix.sha256` | Its SHA-256 checksum, also in the release notes |
| `icd-workbench-<version>.vsix.sigstore.json` | Build provenance: a signed statement from GitHub about which commit and workflow the file was built from |
| `LICENSE`, `THIRD-PARTY-NOTICES.md` | The licence, and those of the code and fonts in the package. Both are in the package too |

To compare the checksum, with both files in the same folder:

| System | Command |
|---|---|
| macOS | `shasum -a 256 -c icd-workbench-<version>.vsix.sha256` |
| Linux | `sha256sum -c icd-workbench-<version>.vsix.sha256` |
| Windows (PowerShell) | `Get-FileHash icd-workbench-<version>.vsix`, and compare by eye |

To check the provenance, with the [GitHub command line](https://cli.github.com):

```sh
gh attestation verify icd-workbench-<version>.vsix --repo thubbard88/IcdDatabaseTool
```

It says where the file comes from. It does not say that the software is free of faults.

## Upgrade

1. Save your work, and back up the project: [Running it](operations.md#back-up) has the commands. It also has the steps for a team, and what to do after a fault.
2. Read the changes in the release notes. When they name a new data format, agree on a time with everyone who works on the project: older versions cannot open the project once it is saved in the new format.
3. Install the new `.vsix` over the old one, and reload the window when the editor asks.

Opening a project does not change its files. The first save writes them in the format of the new version. Where the folder changes to another format, the workbench asks first.

## Go back to an older version

1. Install the older `.vsix`. In a terminal: `code --install-extension icd-workbench-<version>.vsix --force`
2. Open the project. If it was not saved in a newer data format, that is all.

If it was, the older version says that the data was written by a newer one, and does not open it. **It changes nothing in the folder or the database.** Then either install the newer version again, or go back to the copy from before the upgrade: [restore](operations.md#restore) the folder or the database. Edits made since are not in that copy.

There is no way to turn a project into an older format.

## Data formats

The number is `formatVersion` in `project.json`. [The data format](data-format.md#format-version) has the details.

| Version of ICD Workbench | Writes | Opens | A newer format |
|---|---|---|---|
| 0.0.31 and later | 5, or 6 where a flight software variable is one of a discrete, or 7 where the project has something that is named in [`needs`](data-format.md#version-7) | 1 to 7 | Is refused and left alone |
| 0.0.29 and 0.0.30 | 5 | 1 to 5 | Is refused and left alone |
| 0.0.24 to 0.0.28 | 4 | 1 to 4 | Is refused and left alone |
| 0.0.19 to 0.0.23 | 2 | 1 and 2 | Is refused and left alone |
| 0.0.16 to 0.0.18 | 1 | 1 | Is refused and left alone |
| 0.0.15 | 1, without the number | 1 | **Is not noticed. Do not use it on a project of a later version: saving loses data** |
| 0.0.10 to 0.0.14 | 1, without the number | 1, from before 0.0.15 | Is refused and left alone. Versions before 0.0.10 have not been tried |

In a database that has governed projects, the rules of the server have a form of their own. Version 0.0.30 sets up form 1. Version 0.0.31 also knows form 2, which a governed project needs for flight software variables of discretes and for lists of names, form 3, which looks at more of what an account can have before something is approved or released, form 4, which can hold a project to a release policy, and form 5, which a governed project needs for software as blocks. Projects of an older form go on as before. The administrator [brings the protection up to date](database.md#bring-the-protection-up-to-date), and from then on version 0.0.30 no longer opens the governed projects there.

Software endpoints, signal bindings and configurations have a [format of their own](data-format.md#integrationintegrationjson):

| Version of ICD Workbench | Writes | A newer format |
|---|---|---|
| 0.0.29 and later | 2 once a signal binding says its physical path, 1 until then | Is left alone. The design opens, and no software endpoints are shown |
| 0.0.27 and 0.0.28 | 1 | The same |

With a PostgreSQL database, the tables have a version of their own. See [Versions](database.md#versions).

## What has been tested

| | Tested | How |
|---|---|---|
| VS Code 1.85.0 on Linux | Yes | The smoke test installs the package, opens a project, edits and saves it. It runs on the very file that is released |
| Current VS Code on Linux | Yes | The same. The release notes name the version |
| Windows and macOS, both versions of VS Code | Yes, but not with the released file | The same test, on a package built there from the same commit. [Running it](operations.md#where-it-has-been-run) says on which systems |
| Positron | **No** | It is built on VS Code and installs `.vsix` files, but nobody has tried the workbench in it. A test is prepared, see [Running it](operations.md#where-it-has-been-run) |
| VS Code in a browser | Does not work | The extension needs a computer to run on |
| Remote windows (SSH, WSL, containers) | **No** | |
| PostgreSQL | 17 only | See [the database](database.md) |

If you try one that has not been tested, use a copy of your project, and [report](https://github.com/thubbard88/IcdDatabaseTool/issues) what you find.
