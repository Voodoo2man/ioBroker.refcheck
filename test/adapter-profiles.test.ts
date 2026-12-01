import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { join } from 'node:path';
import type { ScanContext, Source } from '../src/model';
import { discoverAdapterProfiles } from '../src/adapter-profiles';

const MAX_PROFILE_BYTES = 64 * 1024;

function profile(adapter: string, id = 'sample-profile'): Record<string, unknown> {
    return {
        id,
        version: 1,
        adapter,
        collection: { type: 'instance-config' },
        rules: [{ id: 'target', path: ['target'], format: 'id', expected: ['state'] }],
    };
}

async function withPackageRoot(run: (root: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(process.cwd(), 'test', '.adapter-profile-packages-'));
    try {
        await run(root);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

async function writeManifest(root: string, name: string, content: string): Promise<string> {
    const dir = join(root, name);
    const adminDir = join(dir, 'admin');
    await mkdir(adminDir, { recursive: true });
    await writeFile(join(adminDir, 'refcheck-profile.json'), content);
    return dir;
}

async function queriedPrefixes(source: Source): Promise<string[]> {
    const prefixes: string[] = [];
    const ctx: ScanContext = {
        signal: new AbortController().signal,
        timeout: () => () => undefined,
        objects: (_type, prefix) => {
            prefixes.push(prefix);
            return Promise.resolve([]);
        },
        allObjects: () => Promise.resolve({ objects: [], complete: true }),
        object: () => Promise.resolve(null),
        state: () => Promise.resolve(null),
        directory: () => Promise.resolve([]),
        file: () => Promise.resolve(''),
    };
    for await (const extraction of source.collect(ctx)) {
        assert.equal(extraction.coverage, 'not-installed');
    }
    return prefixes;
}

void test('loads a valid profile from the fixed path and deduplicates adapter names', async () => {
    await withPackageRoot(async root => {
        const dir = await writeManifest(root, 'sample', JSON.stringify(profile('sample')));
        await mkdir(join(dir, 'profiles'), { recursive: true });
        await writeFile(join(dir, 'profiles', 'refcheck-profile.json'), '{ malformed decoy');
        let calls = 0;
        const sources = await discoverAdapterProfiles(['sample', 'sample'], name => {
            calls++;
            assert.equal(name, 'sample');
            return dir;
        });

        assert.equal(calls, 1);
        assert.deepEqual(
            sources.map(source => source.id),
            ['profile:sample-profile'],
        );
        assert.deepEqual(await queriedPrefixes(sources[0]), ['system.adapter.sample.']);
    });
});

void test('skips adapters without the manifest at the fixed path', async () => {
    await withPackageRoot(async root => {
        const dir = join(root, 'missing');
        await mkdir(join(dir, 'admin'), { recursive: true });
        await writeFile(join(dir, 'admin', 'other-profile.json'), JSON.stringify(profile('missing')));

        assert.deepEqual(await discoverAdapterProfiles(['missing'], () => dir), []);
        assert.deepEqual(await discoverAdapterProfiles(['not-installed'], () => null), []);
    });
});

void test('reports malformed and mismatched manifests without exposing their contents', async () => {
    await withPackageRoot(async root => {
        const malformedContent = '{"secret":"manifest-secret-marker"';
        const malformedDir = await writeManifest(root, 'malformed', malformedContent);
        const mismatchDir = await writeManifest(root, 'mismatch', JSON.stringify(profile('another-adapter')));
        const dirs = new Map([
            ['malformed', malformedDir],
            ['mismatch', mismatchDir],
        ]);
        const sources = await discoverAdapterProfiles(['malformed', 'mismatch'], name => dirs.get(name) ?? null);

        assert.deepEqual(
            sources.map(source => source.id),
            ['adapter-profile-error:malformed', 'adapter-profile-error:mismatch'],
        );
        const errors = [];
        for (const source of sources) {
            for await (const extraction of source.collect({} as ScanContext)) {
                assert.equal(extraction.coverage, 'error');
                assert.deepEqual(extraction.candidates, []);
                errors.push(...extraction.diagnostics.map(diagnostic => diagnostic.code));
            }
        }
        assert.deepEqual(errors, ['adapter-profile-invalid', 'adapter-profile-adapter-mismatch']);
        assert.equal(JSON.stringify(sources).includes('manifest-secret-marker'), false);
    });
});

void test('accepts exactly 64 KiB and diagnoses larger or unreadable manifests', async () => {
    await withPackageRoot(async root => {
        const exactContent = JSON.stringify(profile('exact-limit'));
        const paddedContent = `${exactContent}${' '.repeat(MAX_PROFILE_BYTES - Buffer.byteLength(exactContent))}`;
        assert.equal(Buffer.byteLength(paddedContent), MAX_PROFILE_BYTES);
        const exactDir = await writeManifest(root, 'exact-limit', paddedContent);
        const oversizedDir = await writeManifest(
            root,
            'oversized',
            `${JSON.stringify(profile('oversized'))}${' '.repeat(MAX_PROFILE_BYTES)}`,
        );
        const unreadableDir = join(root, 'unreadable');
        await mkdir(join(unreadableDir, 'admin', 'refcheck-profile.json'), { recursive: true });
        const dirs = new Map([
            ['exact-limit', exactDir],
            ['oversized', oversizedDir],
            ['unreadable', unreadableDir],
        ]);
        const sources = await discoverAdapterProfiles(
            ['exact-limit', 'oversized', 'unreadable'],
            name => dirs.get(name) ?? null,
        );

        assert.deepEqual(
            sources.map(source => source.id),
            ['profile:sample-profile', 'adapter-profile-error:oversized', 'adapter-profile-error:unreadable'],
        );
        const errors = [];
        for (const source of sources.filter(item => item.id.startsWith('adapter-profile-error:'))) {
            for await (const extraction of source.collect({} as ScanContext)) {
                errors.push(extraction.diagnostics[0]?.code);
            }
        }
        assert.deepEqual(errors, ['adapter-profile-too-large', 'adapter-profile-unreadable']);
    });
});

void test('rejects invalid adapter names before looking up directories', async () => {
    let calls = 0;
    await assert.rejects(
        discoverAdapterProfiles(['valid', '../invalid'], () => {
            calls++;
            return null;
        }),
        { name: 'TypeError', message: 'Invalid adapter name' },
    );
    assert.equal(calls, 0);
});

void test('resolves duplicate profile IDs deterministically and reports the later profile', async () => {
    await withPackageRoot(async root => {
        const alphaDir = await writeManifest(root, 'alpha', JSON.stringify(profile('alpha', 'shared-profile')));
        const zuluDir = await writeManifest(root, 'zulu', JSON.stringify(profile('zulu', 'shared-profile')));
        const dirs = new Map([
            ['alpha', alphaDir],
            ['zulu', zuluDir],
        ]);
        const sources = await discoverAdapterProfiles(['zulu', 'alpha'], name => dirs.get(name) ?? null);

        assert.deepEqual(
            sources.map(source => source.id),
            ['profile:shared-profile', 'adapter-profile-error:zulu'],
        );
        assert.deepEqual(await queriedPrefixes(sources[0]), ['system.adapter.alpha.']);
        for await (const extraction of sources[1].collect({} as ScanContext)) {
            assert.equal(extraction.coverage, 'error');
            assert.deepEqual(
                extraction.diagnostics.map(diagnostic => diagnostic.code),
                ['adapter-profile-duplicate-id'],
            );
        }
    });
});
