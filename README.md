# setup-blood

Installs the [Blood](https://github.com/anomalyco/blood) compiler, checked against the signed attestation of its GitHub release, and puts `blood` on `PATH`.

```yml
- name: Setup Blood
  uses: marcalexiei/setup-blood@0229111db551967f3f2b8223a743a87a2f0c00ce # v1.0.0
  with:
    version: 0.0.23 # defaults to the `toolchain` pin in workspace.blood or package.blood
```

Pin the action to a full commit SHA: the examples are re-pinned to each release.

- Runs on Linux x64 and arm64, macOS arm64 and Windows x64, the platforms Blood publishes builds for. Windows needs Blood 0.0.21 or later, and Blood calls it experimental.
- `version` must be exact: Blood promises no compatibility before 1.0.
- The archive must match the release attestation (`gh release verify-asset`) and hold only files and folders.
- The compiler is not cached with `actions/cache`, whose restored copy would skip the check.
- Sets `BLOOD_TOOLCHAIN` and `BLOOD_TOOLCHAIN_AUTO=0`, so `blood` never downloads another version itself.

Outputs: `version` and `path`, the folder added to `PATH`.
