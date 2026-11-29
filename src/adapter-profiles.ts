import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Source } from './model';
import { profileSource, validateProfile } from './profiles';

const MAX_PROFILE_BYTES = 64 * 1024;
const VALID_ADAPTER_NAME = /^[a-z][a-z0-9_-]{0,62}$/;

type ManifestRead =
    { status: 'missing' } | { status: 'too-large' } | { status: 'unreadable' } | { status: 'read'; content: string };

function diagnosticSource(adapter: string, code: string): Source {
    return {
        id: `adapter-profile-error:${adapter}`,
        async *collect() {
            yield await Promise.resolve({
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [{ code }],
            });
        },
    };
}

function isMissingError(error: unknown): boolean {
    return (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    );
}

async function readManifest(filePath: string): Promise<ManifestRead> {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
        handle = await open(filePath, 'r');
    } catch (error) {
        return isMissingError(error) ? { status: 'missing' } : { status: 'unreadable' };
    }

    try {
        const metadata = await handle.stat();
        if (!metadata.isFile()) {
            return { status: 'unreadable' };
        }
        if (metadata.size > MAX_PROFILE_BYTES) {
            return { status: 'too-large' };
        }

        const buffer = Buffer.alloc(MAX_PROFILE_BYTES + 1);
        let length = 0;
        while (length < buffer.length) {
            const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
            if (bytesRead === 0) {
                break;
            }
            length += bytesRead;
        }
        if (length > MAX_PROFILE_BYTES) {
            return { status: 'too-large' };
        }
        return { status: 'read', content: buffer.toString('utf8', 0, length) };
    } catch {
        return { status: 'unreadable' };
    } finally {
        await handle.close().catch(() => undefined);
    }
}

/**
 * Discover declarative profiles from installed adapter package directories.
 *
 * @param adapterNames Installed adapter names to inspect.
 * @param getAdapterDir Resolve an installed adapter's package directory.
 */
export async function discoverAdapterProfiles(
    adapterNames: readonly string[],
    getAdapterDir: (name: string) => string | null,
): Promise<Source[]> {
    if (
        !Array.isArray(adapterNames) ||
        adapterNames.some(name => typeof name !== 'string' || !VALID_ADAPTER_NAME.test(name))
    ) {
        throw new TypeError('Invalid adapter name');
    }

    const sources: Source[] = [];
    const seenProfileIds = new Set<string>();
    for (const adapter of [...new Set(adapterNames)].sort()) {
        let adapterDir: string | null;
        try {
            adapterDir = getAdapterDir(adapter);
        } catch {
            sources.push(diagnosticSource(adapter, 'adapter-profile-directory-error'));
            continue;
        }
        if (adapterDir === null) {
            continue;
        }
        if (typeof adapterDir !== 'string' || adapterDir.length === 0) {
            sources.push(diagnosticSource(adapter, 'adapter-profile-directory-error'));
            continue;
        }

        const manifestPath = resolve(adapterDir, 'admin', 'refcheck-profile.json');
        const manifest = await readManifest(manifestPath);
        if (manifest.status === 'missing') {
            continue;
        }
        if (manifest.status === 'too-large') {
            sources.push(diagnosticSource(adapter, 'adapter-profile-too-large'));
            continue;
        }
        if (manifest.status === 'unreadable') {
            sources.push(diagnosticSource(adapter, 'adapter-profile-unreadable'));
            continue;
        }

        let profile: ReturnType<typeof validateProfile>;
        try {
            profile = validateProfile(JSON.parse(manifest.content) as unknown);
        } catch {
            sources.push(diagnosticSource(adapter, 'adapter-profile-invalid'));
            continue;
        }
        if (profile.adapter !== adapter) {
            sources.push(diagnosticSource(adapter, 'adapter-profile-adapter-mismatch'));
            continue;
        }
        if (seenProfileIds.has(profile.id)) {
            sources.push(diagnosticSource(adapter, 'adapter-profile-duplicate-id'));
            continue;
        }
        seenProfileIds.add(profile.id);
        sources.push(profileSource(profile));
    }
    return sources;
}
