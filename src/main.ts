import { setTimeout as delay } from 'node:timers/promises';
import { Adapter, getAbsoluteInstanceDataDir, type AdapterOptions as CoreAdapterOptions } from '@iobroker/adapter-core';
import { deleteAliasObjectSafely } from './alias-deletion';
import { removeEnumMemberSafely } from './enum-members';
import { platformContext } from './scan-context';
import { counts, RequestError, ScanService, type AliasDeletionAuthorization } from './service';
import { builtInSources } from './sources';
import { Storage } from './storage';
import { dashboardMessageUser } from './dashboard-auth';

type AdapterOptions = Partial<CoreAdapterOptions>;

type AliasTargetDirection = 'id' | 'read' | 'write';

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function aliasTargetValue(object: ioBroker.Object, direction: AliasTargetDirection): unknown {
    const common = object.common as Record<string, unknown> | undefined;
    const alias = common?.alias;
    if (!isRecord(alias)) {
        return undefined;
    }
    const id = alias.id;
    return direction === 'id' ? (typeof id === 'string' ? id : undefined) : isRecord(id) ? id[direction] : undefined;
}

function aliasTargetShapeMatches(
    object: ioBroker.Object,
    direction: AliasTargetDirection,
    allowUnconfiguredDirectTarget = false,
): boolean {
    const common = object.common as Record<string, unknown> | undefined;
    const alias = common?.alias;
    if (direction === 'id' && allowUnconfiguredDirectTarget) {
        if (alias == null || !isRecord(alias)) {
            return true;
        }
        return !isRecord(alias.id) && (typeof alias.id !== 'string' || alias.id === '');
    }
    if (!isRecord(alias)) {
        return false;
    }
    return direction === 'id' ? typeof alias.id === 'string' && alias.id.length > 0 : isRecord(alias.id);
}

function normalizedAliasTarget(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value : '';
}

class Refcheck extends Adapter {
    private storage?: Storage;
    private service?: ScanService;
    private interval?: ioBroker.Interval;
    private initialization?: Promise<void>;
    private stopping = false;
    private pendingRequests = 0;
    private lastCommand = -1;

    constructor(options: AdapterOptions = {}) {
        super({ ...options, name: 'refcheck' });
        this.on('ready', () => {
            this.initialization = this.onReady();
        });
        this.on('stateChange', (id, state) => this.onStateChange(id, state));
        this.on('message', message => this.onMessage(message));
        this.on('unload', callback => {
            void this.onUnload()
                .catch(() => {
                    this.log.warn('Refcheck could not complete cleanup during shutdown.');
                })
                .finally(callback);
        });
    }

    private async onReady(): Promise<void> {
        try {
            const storage = new Storage(getAbsoluteInstanceDataDir(this));
            await storage.load();
            if (this.stopping) {
                return;
            }
            this.storage = storage;
            this.service = new ScanService(
                storage,
                builtInSources,
                signal => platformContext(this, signal),
                () => this.publish(),
                async ({ aliasId, direction, expectedTargetId, targetId }) => {
                    const aliasObject = await this.getForeignObjectAsync(aliasId);
                    const currentTarget = aliasObject
                        ? normalizedAliasTarget(aliasTargetValue(aliasObject, direction))
                        : '';
                    const allowUnconfiguredDirectTarget = direction === 'id' && expectedTargetId === '';
                    if (
                        !aliasObject ||
                        aliasObject._id !== aliasId ||
                        aliasObject.type !== 'state' ||
                        !aliasId.startsWith('alias.0.') ||
                        !aliasTargetShapeMatches(aliasObject, direction, allowUnconfiguredDirectTarget) ||
                        currentTarget !== expectedTargetId
                    ) {
                        throw new RequestError('Alias changed since this scan');
                    }
                    const targetObject = await this.getForeignObjectAsync(targetId);
                    const targetCommon = targetObject?.common as Record<string, unknown> | undefined;
                    if (
                        !targetObject ||
                        targetObject._id !== targetId ||
                        targetObject.type !== 'state' ||
                        targetId.startsWith('alias.') ||
                        isRecord(targetCommon?.alias)
                    ) {
                        throw new RequestError('Choose an existing non-alias state');
                    }
                    const id = direction === 'id' ? targetId : { [direction]: targetId };
                    await this.extendForeignObjectAsync(aliasId, {
                        common: { alias: { id } },
                    });
                },
                async ({ enumId, index, targetId }) =>
                    removeEnumMemberSafely(
                        enumId,
                        index,
                        targetId,
                        async id => (await this.getForeignObjectAsync(id)) ?? null,
                        async (id, members) => {
                            await this.extendForeignObjectAsync(id, {
                                common: { members: members as string[] },
                            });
                        },
                    ),
                async ({ aliasId, direction, expectedTargetId }) =>
                    deleteAliasObjectSafely(
                        aliasId,
                        direction,
                        expectedTargetId,
                        async id => (await this.getForeignObjectAsync(id)) ?? null,
                        async id => {
                            await this.delForeignObjectAsync(id);
                        },
                    ),
                {
                    instanceId: this.namespace,
                    getObject: (id, user) => this.getForeignObjectAsync(id, { user }),
                    deleteObject: (id, user) => this.delForeignObjectAsync(id, { recursive: false, user }),
                },
            );
            await this.subscribeStatesAsync('scan');
            await this.publish();
            const minutes = this.config.intervalMinutes;
            if (!this.stopping && Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 10080) {
                this.interval = this.setInterval(() => {
                    if (!this.stopping) {
                        try {
                            this.service?.start();
                        } catch {
                            if (!this.stopping) {
                                this.log.warn('Could not start the scheduled reference scan.');
                            }
                        }
                    }
                }, minutes * 60_000);
            }
        } catch (error) {
            this.service = undefined;
            if (!this.stopping) {
                const detail = (error instanceof Error ? error.message : String(error))
                    .replace(/[\r\n]/gu, ' ')
                    .slice(0, 240);
                this.log.error(`Refcheck could not initialize; existing report data was not replaced: ${detail}`);
                await this.setStateAsync('status', 'error', true).catch(() => undefined);
            }
        }
    }

    private async publish(): Promise<void> {
        if (this.stopping || !this.storage || !this.service) {
            return;
        }
        const { findings, hints } = counts(this.storage.current);
        const results = await Promise.allSettled([
            this.setStateChangedAsync('status', this.service.state, true),
            this.setStateChangedAsync('lastScan', this.storage.current.report?.finishedAt ?? 0, true),
            this.setStateChangedAsync('findings', findings, true),
            this.setStateChangedAsync('hints', hints, true),
        ]);
        if (results.some(result => result.status === 'rejected') && !this.stopping) {
            this.log.warn('Refcheck could not update one or more status states.');
        }
    }

    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (
            this.stopping ||
            !this.service ||
            id !== `${this.namespace}.scan` ||
            !state ||
            state.ack ||
            state.val !== true ||
            state.ts <= this.lastCommand
        ) {
            return;
        }
        this.lastCommand = state.ts;
        try {
            this.service.start();
        } catch {
            if (!this.stopping) {
                this.log.warn('Could not start the requested reference scan.');
            }
        }
        try {
            const current = await this.getStateAsync('scan');
            if (!this.stopping && current?.ts === state.ts && !current.ack && current.val === true) {
                await this.setStateAsync('scan', false, true);
            }
        } catch {
            if (!this.stopping) {
                this.log.warn('Could not acknowledge the scan command.');
            }
        }
    }

    private dashboardUser(message: ioBroker.Message): Promise<string | undefined> {
        return dashboardMessageUser(message, {
            getObject: id => this.getForeignObjectAsync(id),
            getState: id => this.getForeignStateAsync(id),
        });
    }

    private async onMessage(message: ioBroker.Message): Promise<void> {
        if (
            !message ||
            message.command !== 'refcheck' ||
            !message.callback ||
            message.callback.ack ||
            typeof message.from !== 'string'
        ) {
            return;
        }
        const reply = (data: object): void => {
            if (!this.stopping) {
                this.sendTo(message.from, message.command, data, message.callback);
            }
        };
        if (this.stopping || !this.service || this.pendingRequests >= 12) {
            reply({ ok: false, error: 'offline' });
            return;
        }
        this.pendingRequests++;
        try {
            const user = await this.dashboardUser(message);
            if (!user) {
                reply({ ok: false, error: 'forbidden' });
                return;
            }
            const request = isRecord(message.message) ? message.message : undefined;
            const batchAction = request?.action;
            let authorization: AliasDeletionAuthorization | undefined;
            if (
                batchAction === 'aliasDeletionCandidates' ||
                batchAction === 'prepareAliasDeletion' ||
                batchAction === 'confirmAliasDeletion' ||
                batchAction === 'cancelAliasDeletion' ||
                batchAction === 'downloadAliasDeletionBackup'
            ) {
                authorization = { user, instanceId: this.namespace };
            }
            if (!this.stopping) {
                reply({ ok: true, data: await this.service.request(message.message, authorization) });
            }
        } catch (error) {
            if (error instanceof RequestError) {
                reply({ ok: false, error: 'invalid', detail: error.message });
            } else {
                const request = isRecord(message.message) ? message.message : undefined;
                const action =
                    typeof request?.action === 'string'
                        ? request.action.replace(/[^a-zA-Z0-9_-]/gu, '').slice(0, 64) || 'unknown'
                        : 'unknown';
                const detail = (error instanceof Error ? error.message : String(error))
                    .replace(/[\r\n]/gu, ' ')
                    .slice(0, 240);
                this.log.warn(`Dashboard request ${action} failed: ${detail}`);
                reply({ ok: false, error: 'failed', detail });
            }
        } finally {
            this.pendingRequests--;
        }
    }

    private async onUnload(): Promise<void> {
        this.stopping = true;
        if (this.interval !== undefined) {
            this.clearInterval(this.interval);
        }
        const timeout = new AbortController();
        try {
            const cleanup = Promise.allSettled([this.service?.stop(), this.initialization]);
            await Promise.race([cleanup, delay(1500, undefined, { signal: timeout.signal }).catch(() => undefined)]);
        } finally {
            timeout.abort();
        }
    }
}

if (require.main === module) {
    new Refcheck();
} else {
    module.exports = (options: AdapterOptions) => new Refcheck(options);
}
