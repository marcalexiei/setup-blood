import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'setup-blood-'));
after(() => {
  // The installed std-store is read-only.
  spawnSync('chmod', ['-R', 'u+w', dir]);
  rmSync(dir, { recursive: true, force: true });
});

const fakeBin = path.join(dir, 'bin');
mkdirSync(fakeBin);
// Logs each call and copies $FAKE_ARCHIVE to the -o path; fails as a 404 would when $FAKE_FAIL is set.
writeFileSync(
  path.join(fakeBin, 'curl'),
  `#!/usr/bin/env bash
echo "$*" >> "$CURL_CALLS"
[ -z "$FAKE_FAIL" ] || exit 22
prev=''; for arg in "$@"; do [ "$prev" = -o ] && out="$arg"; prev="$arg"; done
cp "$FAKE_ARCHIVE" "$out"
`,
  { mode: 0o755 },
);
// Logs each call and exits with $FAKE_GH_STATUS, as \`gh release verify-asset\` would.
writeFileSync(
  path.join(fakeBin, 'gh'),
  '#!/usr/bin/env bash\necho "$*" >> "$GH_CALLS"\nexit "${FAKE_GH_STATUS:-0}"\n',
  { mode: 0o755 },
);

/** Packs a toolchain folder, after `prepare` adds to it, into a gzipped tarball. */
function pack(name: string, prepare: (root: string) => void, members = ['.']): string {
  const root = path.join(dir, `${name}-root`);
  mkdirSync(root);
  prepare(root);
  const archive = path.join(dir, `${name}.tar.gz`);
  const result = spawnSync('tar', ['-czPf', archive, '-C', root, ...members], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return archive;
}

function toolchain(root: string): void {
  writeFileSync(
    path.join(root, 'blood'),
    '#!/usr/bin/env bash\necho "$BLOOD_TOOLCHAIN $*" >> "$BLOOD_CALLS"\n',
    { mode: 0o755 },
  );
  mkdirSync(path.join(root, 'std-store'));
  writeFileSync(path.join(root, 'std-store', 'sysroot.k2'), 'sysroot');
  spawnSync('touch', ['-t', '202001020304.05', path.join(root, 'std-store', 'sysroot.k2')]);
}

const goodArchive = pack('good', toolchain);
const linkArchive = pack('link', (root) => {
  toolchain(root);
  symlinkSync('/etc/passwd', path.join(root, 'passwd'));
});
const outsideFile = path.join(dir, 'outside');
writeFileSync(outsideFile, 'outside');
const absoluteArchive = pack('absolute', toolchain, ['.', outsideFile]);
const emptyArchive = pack('empty', (root) => {
  writeFileSync(path.join(root, 'README.md'), 'no toolchain');
});

interface Options {
  version?: string;
  /** Files in the working directory, by name. */
  files?: Record<string, string>;
  os?: string;
  arch?: string;
  archive?: string;
  curlFails?: boolean;
  ghStatus?: number;
  /** Versions whose marker is already in the tool cache. */
  installed?: Array<string>;
  /** Leaves a 0.0.19 folder without its marker, as a failed install would. */
  leftover?: boolean;
}

interface Result {
  status: number | null;
  stdout: string;
  output: string;
  env: string;
  path: string;
  /** Each curl, gh and blood call's arguments, one line per call. */
  curl: Array<string>;
  gh: Array<string>;
  blood: Array<string>;
  toolCache: string;
  temp: string;
}

let run = 0;

function install(options: Options = {}): Result {
  run += 1;
  const work = path.join(dir, `run-${run}`);
  const project = path.join(work, 'project');
  const toolCache = path.join(work, 'tool');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(work, 'temp'));
  for (const [name, content] of Object.entries(options.files ?? {})) {
    writeFileSync(path.join(project, name), content);
  }
  for (const version of options.installed ?? []) {
    const installed = path.join(toolCache, 'blood', version, 'arm64');
    mkdirSync(installed, { recursive: true });
    toolchain(installed);
    writeFileSync(path.join(toolCache, 'blood', version, 'arm64.complete'), '');
  }
  if (options.leftover) {
    mkdirSync(path.join(toolCache, 'blood', '0.0.19', 'arm64', 'std-store'), { recursive: true });
    writeFileSync(path.join(toolCache, 'blood', '0.0.19', 'arm64', 'stale'), '');
    spawnSync('chmod', ['a-w', path.join(toolCache, 'blood', '0.0.19', 'arm64', 'std-store')]);
  }

  const result = spawnSync('bash', [path.join(import.meta.dirname, 'install.sh')], {
    encoding: 'utf8',
    env: {
      PATH: [fakeBin, process.env['PATH']].join(path.delimiter),
      REQUESTED_VERSION: options.version ?? '',
      WORKING_DIRECTORY: project,
      RUNNER_OS: options.os ?? 'macOS',
      RUNNER_ARCH: options.arch ?? 'ARM64',
      RUNNER_TEMP: path.join(work, 'temp'),
      RUNNER_TOOL_CACHE: toolCache,
      GITHUB_OUTPUT: path.join(work, 'output'),
      GITHUB_ENV: path.join(work, 'env'),
      GITHUB_PATH: path.join(work, 'path'),
      CURL_CALLS: path.join(work, 'curl.log'),
      GH_CALLS: path.join(work, 'gh.log'),
      BLOOD_CALLS: path.join(work, 'blood.log'),
      FAKE_ARCHIVE: options.archive ?? goodArchive,
      FAKE_FAIL: options.curlFails ? '1' : '',
      FAKE_GH_STATUS: String(options.ghStatus ?? 0),
    },
  });
  const read = (file: string): string => {
    const full = path.join(work, file);
    return existsSync(full) ? readFileSync(full, 'utf8') : '';
  };
  const lines = (file: string): Array<string> => read(file).trim().split('\n').filter(Boolean);
  return {
    status: result.status,
    stdout: result.stdout,
    output: read('output'),
    env: read('env'),
    path: read('path'),
    curl: lines('curl.log'),
    gh: lines('gh.log'),
    blood: lines('blood.log'),
    toolCache,
    temp: path.join(work, 'temp'),
  };
}

/** What the tool cache holds besides a version's folders: nothing, once an install ends. */
function strays(toolCache: string): Array<string> {
  const root = path.join(toolCache, 'blood');
  return existsSync(root) ? readdirSync(root).filter((name) => name.startsWith('.')) : [];
}

test('installs the version pinned in package.blood, checked against the release attestation', () => {
  const result = install({ files: { 'package.blood': 'Package {\n  toolchain: "0.0.19"\n}\n' } });
  assert.equal(result.status, 0, result.stdout);
  const installed = path.join(result.toolCache, 'blood', '0.0.19', 'arm64');
  assert.equal(result.output, `version=0.0.19\npath=${installed}\n`);
  assert.equal(result.path, `${installed}\n`);
  assert.equal(result.env, 'BLOOD_TOOLCHAIN=0.0.19\nBLOOD_TOOLCHAIN_AUTO=0\n');
  assert.equal(result.curl.length, 1);
  assert.match(
    result.curl[0] ?? '',
    / https:\/\/github\.com\/anomalyco\/blood\/releases\/download\/v0\.0\.19\/blood-0\.0\.19-macos-arm64\.tar\.gz$/,
  );
  assert.match(
    result.gh[0] ?? '',
    /^release verify-asset v0\.0\.19 .*\/blood-0\.0\.19-macos-arm64\.tar\.gz --repo anomalyco\/blood$/,
  );
  assert.deepEqual(result.blood, ['0.0.19 --version']);
  assert.ok(existsSync(`${installed}.complete`));
  assert.deepEqual(strays(result.toolCache), []);
  assert.deepEqual(readdirSync(result.temp), []);
});

test('keeps the std-store file times and makes it read-only', () => {
  const result = install({ version: '0.0.19' });
  const sysroot = path.join(
    result.toolCache,
    'blood',
    '0.0.19',
    'arm64',
    'std-store',
    'sysroot.k2',
  );
  assert.equal(statSync(sysroot).mtime.getFullYear(), 2020);
  for (const file of [sysroot, path.dirname(sysroot)]) {
    assert.throws(() => {
      accessSync(file, constants.W_OK);
    });
  }
});

test('downloads the build for each supported runner', () => {
  for (const [os, arch, host] of [
    ['Linux', 'X64', 'linux-x86_64'],
    ['Linux', 'ARM64', 'linux-arm64'],
    ['macOS', 'ARM64', 'macos-arm64'],
  ] as const) {
    const result = install({ version: '0.0.19', os, arch });
    assert.equal(result.status, 0, result.stdout);
    assert.match(result.curl[0] ?? '', new RegExp(`/blood-0\\.0\\.19-${host}\\.tar\\.gz$`));
  }
});

test('prefers workspace.blood to package.blood, as Blood does', () => {
  const result = install({
    files: {
      'workspace.blood': 'Workspace { members: ["app"], toolchain: "0.0.19" }',
      'package.blood': 'Package { toolchain: "0.0.18" }',
    },
  });
  assert.match(result.output, /^version=0\.0\.19$/m);
});

test('prefers the version input to the pin', () => {
  const result = install({
    version: 'v0.0.19',
    files: { 'package.blood': 'Package { toolchain: "0.0.18" }' },
  });
  assert.match(result.output, /^version=0\.0\.19$/m);
});

test('skips commented-out pins, but not a pin after a URL', () => {
  const result = install({
    files: {
      'package.blood': [
        '// toolchain: "0.0.1"',
        'Package { deps: [.Git { url: "https://example.com/x" }], toolchain: "0.0.19" } // toolchain: "0.0.2"',
        'Package { my_toolchain: "0.0.3" }',
      ].join('\n'),
    },
  });
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.output, /^version=0\.0\.19$/m);
});

for (const [what, files, message] of [
  ['no manifest', {}, /has no workspace\.blood or package\.blood/],
  ['a manifest with no pin', { 'package.blood': 'Package {}' }, /pin one in .*package\.blood/],
  [
    'a manifest that pins twice',
    { 'package.blood': 'Package { toolchain: "0.0.19", toolchain: "0.0.18" }' },
    /pins toolchain more than once/,
  ],
] as const) {
  test(`fails on ${what}`, () => {
    const result = install({ files });
    assert.equal(result.status, 1);
    assert.match(result.stdout, message);
    assert.deepEqual(result.curl, []);
  });
}

for (const version of ['latest', '0.0', '^0.0.19', '0.0.19-rc.1', '00.0.19']) {
  test(`rejects ${version} as not an exact version`, () => {
    const result = install({ version });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error::Set version to an exact Blood version/);
    assert.deepEqual(result.curl, []);
  });
}

for (const [os, arch] of [
  ['Windows', 'X64'],
  ['macOS', 'X64'],
] as const) {
  test(`fails on ${os} ${arch}, which Blood has no build for`, () => {
    const result = install({ version: '0.0.19', os, arch });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error::Blood publishes no build for/);
    assert.deepEqual(result.curl, []);
  });
}

test('downloads nothing when the tool cache has the version', () => {
  const result = install({ version: '0.0.19', installed: ['0.0.19'] });
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.curl, []);
  assert.deepEqual(result.gh, []);
  assert.deepEqual(result.blood, ['0.0.19 --version']);
});

test('replaces a folder a failed install left behind', () => {
  const result = install({ version: '0.0.19', leftover: true });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(existsSync(path.join(result.toolCache, 'blood', '0.0.19', 'arm64', 'stale')), false);
});

test('fails when the download fails', () => {
  const result = install({ version: '0.0.19', curlFails: true });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::Could not download blood-0\.0\.19-macos-arm64\.tar\.gz/);
  assert.deepEqual(result.gh, []);
  assert.deepEqual(readdirSync(result.temp), []);
});

test('installs nothing that does not match the release attestation', () => {
  const result = install({ version: '0.0.19', ghStatus: 1 });
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /::error::blood-0\.0\.19-macos-arm64\.tar\.gz does not match the signed attestation/,
  );
  assert.equal(existsSync(path.join(result.toolCache, 'blood', '0.0.19')), false);
  assert.deepEqual(result.blood, []);
  assert.deepEqual(readdirSync(result.temp), []);
});

for (const [what, archive, message] of [
  ['a link', linkArchive, /holds an entry that is neither a file nor a folder/],
  ['an absolute path', absoluteArchive, /holds a path outside its folder/],
  ['no toolchain', emptyArchive, /holds no blood executable and std-store/],
] as const) {
  test(`installs nothing from an archive with ${what}`, () => {
    const result = install({ version: '0.0.19', archive });
    assert.equal(result.status, 1);
    assert.match(result.stdout, message);
    assert.equal(existsSync(path.join(result.toolCache, 'blood', '0.0.19')), false);
    assert.deepEqual(strays(result.toolCache), []);
    assert.deepEqual(result.blood, []);
  });
}
