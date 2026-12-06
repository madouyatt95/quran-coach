import { scoreQuranLabTake, type QuranLabDiagnosis } from './quranLabFeedback';

type Input = Parameters<typeof scoreQuranLabTake>[0];
type HeadName = Parameters<Input['heads']['get']>[0];
type Head = NonNullable<ReturnType<Input['heads']['get']>>;

export type QuranLabWorkerInput = Omit<Input, 'heads'> & { heads: Partial<Record<HeadName, Head>> };

self.onmessage = ({ data }: MessageEvent<QuranLabWorkerInput>) => {
    const { heads, ...input } = data;
    const diagnosis: QuranLabDiagnosis = scoreQuranLabTake({ ...input, heads: { get: name => heads[name] } });
    self.postMessage(diagnosis);
};
