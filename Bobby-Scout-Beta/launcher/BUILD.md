# Windows x64 launcher build

This launcher is a PE32+ Windows console executable, built on Linux. It does not contain Python, uv, a wheelhouse, or Valve assets. First authorized launch downloads Astral uv, uv-managed CPython 3.12 x64, and the pinned upstream package wheels. Follow the product START-HERE guide for use.

Build from this directory with the official [Go 1.27.5 Linux x86-64 SDK](https://go.dev/dl/go1.27.5.linux-amd64.tar.gz), SHA-256:
174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91

    GO=/path/to/go/bin/go
    digest=$(sha256sum ../requirements-beta.txt | cut -d ' ' -f 1)
    CGO_ENABLED=0 GOOS=windows GOARCH=amd64 GOPROXY=off GOTOOLCHAIN=local \
      "$GO" build -buildvcs=false -mod=readonly -trimpath \
      -ldflags "-s -w -X main.requirementsSHA=$digest" \
      -o 'Start Bobby Scout.exe' .
    file 'Start Bobby Scout.exe'
    objdump -f 'Start Bobby Scout.exe'
    sha256sum 'Start Bobby Scout.exe'
    GOPROXY=off GOTOOLCHAIN=local "$GO" test -buildvcs=false -v .

When using scripts/build-release.py, explicitly pass the verified executable with
--launcher (or pass a previously verified ZIP with --baseline-launcher). There
is no default launcher input. The resulting ZIP names the executable
Start Bobby Scout.exe at its application root beside requirements-beta.txt,
src/, and web/. Preserve the notices in this directory. Do not package the
user's per-machine runtime cache, downloaded archive, or uploaded demos.

The launcher uses the [official Astral uv Windows x64 release](https://github.com/astral-sh/uv/releases/tag/0.13.17).
The pinned ZIP is uv-x86_64-pc-windows-msvc.zip; SHA-256:
36f0b1614657755db8782842a627bc56f293a6275cfc5d14fa2d62b215646a55

The test suite can verify that official ZIP without executing it: set
BOBBY_TEST_UV_ZIP to the path of a downloaded copy. Future version bumps must
update the launcher URL and SHA together. The executable embeds the hash of
requirements-beta.txt; changes to the requirements require a rebuild.

A valid x86-64 PE header, build, and Linux unit tests do not certify Windows
execution. The clean Windows test must confirm first-run consent, a successful
runtime download, a complete local demo import, reuse without another install,
and any unsigned-app warnings. No authenticode signature is asserted.
