import { javascriptSource } from './javascript';
import { vis2Source } from './vis2';
import { text2commandSource } from './text2command';
import { matterSource } from './matter';
import { iotSource } from './iot';
import { yahkaSource } from './yahka';
import { alexa2Source } from './alexa2';
import { echartsSource } from './echarts';
import { aliasSource } from './alias';
import { scenesSource } from './scenes';
import { schedulerSource } from './scheduler';
import { eventlistSource } from './eventlist';
import { iqontrolSource } from './iqontrol';
import { auraSource } from './aura';
import type { Source } from '../model';

export const builtInSources: readonly Source[] = [
    javascriptSource,
    vis2Source,
    text2commandSource,
    matterSource,
    iotSource,
    yahkaSource,
    alexa2Source,
    echartsSource,
    aliasSource,
    scenesSource,
    schedulerSource,
    eventlistSource,
    iqontrolSource,
    auraSource,
];

export {
    javascriptSource,
    vis2Source,
    text2commandSource,
    matterSource,
    iotSource,
    yahkaSource,
    alexa2Source,
    echartsSource,
    aliasSource,
    scenesSource,
    schedulerSource,
    eventlistSource,
    iqontrolSource,
    auraSource,
};
