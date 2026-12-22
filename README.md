# setup-blood

Installs the [Blood](https://github.com/anomalyco/blood) compiler, checked against the signed attestation of its GitHub release, and puts `blood` on `PATH`.

> [!NOTE]
> For security, pin the action to a full commit SHA rather than a mutable ref like `@main`.
> The examples below are re-pinned to each release's SHA, which the [release page](https://github.com/marcalexiei/setup-blood/releases) also lists.

- Version from the `toolchain` pin of the project:

  ```yml
  - name: Checkout
    uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with:
      persist-credentials: false

  - name: Setup Blood
    uses: marcalexiei/setup-blood@main
  ```

- Explicit version:

  ```yml
  - name: Setup Blood
    uses: marcalexiei/setup-blood@main
    with:
      version: 0.0.19
  ```

`version` takes an exact version only: Blood promises no compatibility before 1.0.
Without it, the version comes from `toolchain: "X.Y.Z"` in `workspace.blood`, or else `package.blood`, in `working-directory`: the files Blood itself reads the pin from.

Blood publishes builds for Linux x64 and arm64 and macOS arm64, so those are the runners it installs on.
Native builds on Linux also need Clang 16 or later.

## How the download is checked

- The archive is checked with `gh release verify-asset` against the release's attestation, which GitHub signs with Sigstore and which lists the digest of every asset of an immutable release.
  A changed or swapped file fails the job before anything is unpacked.
- It is unpacked only if it holds nothing but files and folders under its own root: no links, absolute paths or `..`.
- `token`, `github.token` by default, is passed only to that `gh` command, and is never saved on the runner.

It installs into the runner's tool cache, which a self-hosted runner keeps for later jobs.
It does not save the compiler with `actions/cache`: a restored copy would skip the check, and the download is about as fast.

For the rest of the job, `BLOOD_TOOLCHAIN` is set to the installed version and `BLOOD_TOOLCHAIN_AUTO` to `0`.
`blood` then runs this version even in a project that pins another, rather than downloading that one itself.

## Outputs

- `version`: the installed version.
- `path`: the folder holding `blood`, added to `PATH`.
