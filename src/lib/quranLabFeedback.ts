export type QuranLabPreset = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
export type QuranLabHeadName = 'log_probs' | 'inter1_log_probs' | 'timing_log_probs' | 'gem' | 'attr_qalqalah';
export type QuranLabHead = {frames: number; classes: number; values: ArrayLike<number>};

type SiteClass = 'vowel_sub' | 'vowel_del' | 'vowel_ins' | 'short_to_long' | 'long_to_short' | 'cons_sub' | 'cons_del';
export type MaddClass = 'fixed2' | 'muttasil' | 'free' | 'lazim';
type Check = SiteClass | 'madd' | 'gemination' | 'qalqalah';

export type QuranLabAnnotations = {
    lengthening: readonly {unit: number; class: MaddClass; scoring: readonly number[]}[];
    geminate: readonly number[];
};

export type QuranLabFinding = {
    kind: 'letter' | 'haraka' | 'madd' | 'shadda' | 'qalqalah';
    check: Check;
    unit: number;
    word: number;
    experimental: boolean;
    expected?: number;
    heard?: number;
    counts?: readonly number[];
    fromMs?: number;
    toMs?: number;
};

export type QuranLabDiagnosis = {
    status: 'checked' | 'insufficient' | 'unsupported';
    checks: readonly Check[];
    findings: readonly QuranLabFinding[];
};

export type TajwidCoachOptions = { madd: boolean; qalqalah: boolean };

export type QuranLabTake = {
    // Reference for one verse in Hafs, read from its start to a stop.
    units: ArrayLike<number>;
    heads: {get: (name: QuranLabHeadName) => QuranLabHead | null | undefined};
    calibration: unknown;
    context: string;
    preset?: QuranLabPreset;
    allowExperimental?: boolean;
    timingRules?: TajwidCoachOptions;
    // Positions have word bars removed, joined against the SDK reference.
    annotations?: QuranLabAnnotations;
    // Streaming checks use a short sound window and test only the internal vowel in it.
    liveVowel?: number;
};

type CalibrationCheck = { status?: string };
type CalibratedTau = CalibrationCheck & {tau?: number; preset_tau?: Partial<Record<QuranLabPreset, number>>};
type Cuts = CalibrationCheck & {'2|4'?: number; '4|6'?: number};
type Calibration = {
    classes?: SiteClass[];
    contexts?: Record<string, {
        fusion?: {heads?: string[]; a?: Partial<Record<SiteClass | 'default', number>>; clip?: number[]; inter1_prep?: string};
        sites?: Partial<Record<SiteClass, CalibrationCheck & {thresholds?: Partial<Record<QuranLabPreset, number>>}>>;
        gemination?: CalibratedTau;
        qalqalah?: CalibratedTau;
        madd?: CalibrationCheck & {
            min_short_vowels?: number;
            cuts?: Partial<Record<MaddClass,Cuts>>;
            preset_cuts?: Partial<Record<QuranLabPreset, Partial<Record<MaddClass,Cuts>>>>;
        };
    }>;
};

type Span = {from: number; to: number};
const negativeInfinity = Number.NEGATIVE_INFINITY;
const vocabularySize = 38;
export const QURAN_LAB_TIMING_MS = 20;
const shortVowel = (unit: number) => unit >= 31 && unit <= 33;
const longVowel = (unit: number) => unit >= 34 && unit <= 36;
const vowel = (unit: number) => shortVowel(unit) || longVowel(unit);
const consonant = (unit: number) => unit >= 2 && unit <= 29;
const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const allows = (check: CalibrationCheck | undefined, optIn: boolean) => check?.status === 'validated'
    || (optIn && (check?.status === 'experimental' || check?.status === 'unverified'));

function readCalibration(data: unknown): Calibration | null {
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { return null; }
    }
    return data && typeof data === 'object' ? data as Calibration : null;
}

function readHead(head: QuranLabHead | null | undefined, classes: number): head is QuranLabHead {
    return !!head && Number.isInteger(head.frames) && head.frames > 0 && head.frames <= 4000
        && head.classes === classes && head.values.length === head.frames * classes;
}

function logAdd(a: number, b: number): number {
    if (a === negativeInfinity) return b;
    if (b === negativeInfinity) return a;
    return a > b ? a + Math.log1p(Math.exp(b-a)) : b + Math.log1p(Math.exp(a-b));
}

function emission(head: QuranLabHead, frame: number, unit: number) {
    return head.values[frame * head.classes + unit];
}

type Alternative = {check: SiteClass; position: number; remove: 0 | 1; replacement?: number};
function* siteAlternatives(path: readonly number[], site: number): Generator<Alternative> {
    const next = path[site+1];
    for (let unit=2; unit<=30; unit++) {
        if (unit !== path[site]) yield {check:'cons_sub', position:site, remove:1, replacement:unit};
    }
    yield {check:'cons_del', position:site, remove:1};
    if (vowel(next)) {
        for (let unit=31; unit<=36; unit++) {
            if (unit === next) continue;
            const check = next+3 === unit ? 'short_to_long' : next-3 === unit ? 'long_to_short' : 'vowel_sub';
            yield {check, position:site+1, remove:1, replacement:unit};
        }
        yield {check:'vowel_del', position:site+1, remove:1};
    } else {
        for (let unit=31; unit<=36; unit++) yield {check:'vowel_ins', position:site+1, remove:0, replacement:unit};
    }
}

// Full CTC forward/backward over the reference. For each edit, reuse the
// unchanged prefix and suffix and run a forward pass over just its local states.
// The suffix contribution is counted once, at the frame on which it is entered.
function likelihoods(head: QuranLabHead, path: readonly number[], mergeBar: boolean) {
    const states = [0, ...path.flatMap(unit => [unit, 0])];
    const stateCount = states.length;
    const frameCount = head.frames;
    const forward = new Float64Array(frameCount * stateCount).fill(negativeInfinity);
    const backward = new Float64Array(frameCount * stateCount).fill(negativeInfinity);
    const read = (frame: number, unit: number) => mergeBar && unit === 0
        ? logAdd(emission(head, frame, 0), emission(head, frame, 1))
        : emission(head, frame, unit);
    const jumpInto = (state: number) => state >= 2 && states[state] !== 0 && states[state] !== states[state-2];

    forward[0] = read(0,0);
    forward[1] = read(0,states[1]);
    for (let frame=1; frame<frameCount; frame++) {
        const row = frame*stateCount, previous = row-stateCount;
        for (let state=0; state<stateCount; state++) {
            let value = forward[previous+state];
            if (state > 0) value = logAdd(value, forward[previous+state-1]);
            if (jumpInto(state)) value = logAdd(value, forward[previous+state-2]);
            forward[row+state] = value+read(frame,states[state]);
        }
    }

    const lastRow = (frameCount-1)*stateCount;
    backward[lastRow+stateCount-1] = read(frameCount-1,0);
    backward[lastRow+stateCount-2] = read(frameCount-1,states[stateCount-2]);
    for (let frame=frameCount-2; frame>=0; frame--) {
        const row = frame*stateCount, next = row+stateCount;
        for (let state=stateCount-1; state>=0; state--) {
            let value = backward[next+state];
            if (state+1 < stateCount) value = logAdd(value, backward[next+state+1]);
            if (state+2 < stateCount && jumpInto(state+2)) value = logAdd(value, backward[next+state+2]);
            backward[row+state] = value+read(frame,states[state]);
        }
    }

    function alternative(edit: Alternative) {
        const prefix = 2*edit.position-1;
        const suffix = 2*(edit.position+edit.remove)+1;
        const leftToken = states[prefix];
        const rightToken = states[suffix];
        const hasPrefix = prefix >= 0;
        const hasSuffix = suffix < stateCount;
        const nextToken = edit.replacement;

        let before = hasPrefix ? negativeInfinity : read(0,0);
        let token = hasPrefix || nextToken === undefined ? negativeInfinity : read(0,nextToken);
        let after = negativeInfinity;
        let result = !hasPrefix && nextToken === undefined && hasSuffix ? backward[suffix] : negativeInfinity;
        for (let frame=1; frame<frameCount; frame++) {
            const row = frame*stateCount;
            const left = hasPrefix ? forward[row-stateCount+prefix] : negativeInfinity;
            if (hasSuffix) {
                let exit = nextToken === undefined ? before : after;
                if (nextToken === undefined ? leftToken !== rightToken : nextToken !== rightToken) {
                    exit = logAdd(exit, nextToken === undefined ? left : token);
                }
                result = logAdd(result, exit+backward[row+suffix]);
            }
            if (nextToken !== undefined) {
                after = logAdd(after,token)+read(frame,0);
                let enter = logAdd(token,before);
                if (leftToken !== nextToken) enter = logAdd(enter,left);
                token = enter+read(frame,nextToken);
            }
            before = logAdd(before,left)+read(frame,0);
        }
        if (hasSuffix) return result;
        if (nextToken !== undefined) return logAdd(after,token);
        return logAdd(before,hasPrefix ? forward[lastRow+prefix] : negativeInfinity);
    }

    return {base:logAdd(forward[lastRow+stateCount-1], forward[lastRow+stateCount-2]), alternative};
}

// Maximum-likelihood timing alignment. Unlike the CTC comparison, this has
// blank states at word boundaries only. Ties use stay > step > jump.
export function alignQuranLabTiming(head: QuranLabHead, path: readonly number[], words: readonly number[]): Span[] | null {
    if (!path.length || !readHead(head,vocabularySize) || head.frames<path.length
        || head.frames*path.length>3_000_000) return null;
    const states=[0], indices=[-1];
    path.forEach((unit,i) => {
        if (i > 0 && words[i] !== words[i-1]) { states.push(0); indices.push(-1); }
        states.push(unit); indices.push(i);
    });
    states.push(0); indices.push(-1);
    const n=states.length, pointers = new Uint8Array(head.frames*n);
    let previous=new Float64Array(n).fill(negativeInfinity), current=new Float64Array(n);
    previous[0]=emission(head,0,0);
    previous[1]=emission(head,0,states[1]);
    for (let frame=1; frame<head.frames; frame++) {
        for (let state=0;state<n;state++) {
            let best=previous[state], step=0;
            if (state>0 && previous[state-1]>best) { best=previous[state-1]; step=1; }
            if (state>1 && states[state-1]===0 && previous[state-2]>best) { best=previous[state-2]; step=2; }
            current[state]=best+emission(head,frame,states[state]);
            pointers[frame*n+state]=step;
        }
        [previous,current]=[current,previous];
    }
    let state=previous[n-1]>=previous[n-2]?n-1:n-2;
    if (!isFiniteNumber(previous[state])) return null;
    const spans=path.map(()=>({from:-1,to:-1}));
    for (let frame=head.frames-1;frame>=0;frame--) {
        const i=indices[state];
        if (i>=0) {
            spans[i].from=frame;
            if (spans[i].to<0) spans[i].to=frame+1;
        }
        state-=pointers[frame*n+state];
    }
    return spans.every(span=>span.from>=0)?spans:null;
}

export const qalqalahUnits: readonly number[] = [3,6,9,17,22];

export function quranLabMaddCount(ratio: number, lower: number, upper: number) {
    return ratio < lower ? 2 : ratio < Math.max(lower,upper) ? 4 : 6;
}

export function createQuranLabTimingChecks(calibration: unknown, context: string, preset: QuranLabPreset, optIn: {
    madd: boolean; qalqalah: boolean;
}) {
    const params=readCalibration(calibration)?.contexts?.[context];
    const madd=params?.madd, qalqalah=params?.qalqalah;
    const minShortVowels=allows(madd,optIn.madd) && isFiniteNumber(madd?.min_short_vowels)
        ? Math.max(1,madd.min_short_vowels) : undefined;
    return {
        minShortVowels,
        madd(kind: MaddClass, counts: readonly number[], ratio: number) {
            if (minShortVowels===undefined || !isFiniteNumber(ratio) || ratio<=0 || !counts.length) return undefined;
            const cuts=madd?.preset_cuts?.[preset]?.[kind]??madd?.cuts?.[kind]
                ??madd?.preset_cuts?.[preset]?.free??madd?.cuts?.free;
            if (!isFiniteNumber(cuts?.['2|4']) || !isFiniteNumber(cuts?.['4|6'])
                || (kind==='lazim' && !allows(cuts,optIn.madd))) return undefined;
            const heard=quranLabMaddCount(ratio,cuts['2|4'],cuts['4|6']);
            return { heard, valid: counts.includes(heard), experimental: madd?.status!=='validated'||(kind==='lazim'&&cuts.status!=='validated') };
        },
        gemination(head: QuranLabHead | undefined, optIn = false) {
            const config = params?.gemination;
            const threshold = config?.preset_tau?.[preset] ?? config?.tau;
            if (!allows(config,optIn) || !isFiniteNumber(threshold) || threshold < 0 || threshold > 1 || !readHead(head,2)) return;
            let held = 0;
            for (let frame = 0; frame < head.frames; frame++) held += emission(head,frame,1);
            const probability = held / head.frames;
            if (!isFiniteNumber(probability) || probability < 0 || probability > 1) return;
            return { valid:probability >= threshold, experimental:config?.status !== 'validated' };
        },
        qalqalah(probability: number) {
            const threshold=qalqalah?.preset_tau?.[preset]??qalqalah?.tau;
            if (!allows(qalqalah,optIn.qalqalah) || !isFiniteNumber(threshold) || threshold<0 || threshold>1
                || !isFiniteNumber(probability) || probability<0 || probability>1) return undefined;
            return { valid: probability>=threshold, experimental: qalqalah?.status!=='validated' };
        },
    };
}

export function scoreQuranLabTake(take: QuranLabTake): QuranLabDiagnosis {
    const diagnosis={ status:'unsupported' as QuranLabDiagnosis['status'], checks:[] as Check[], findings:[] as QuranLabFinding[] };
    const calibration=readCalibration(take.calibration), params=calibration?.contexts?.[take.context];
    if (!params || !take.units.length || take.units.length>1200) return diagnosis;

    let word=1;
    const path:number[]=[], words:number[]=[];
    for (const unit of Array.from(take.units)) {
        if (!Number.isInteger(unit) || unit<1 || unit>36) return diagnosis;
        if (unit === 1) word++;
        else { path.push(unit); words.push(word); }
    }
    if (!path.length) return diagnosis;

    const preset=take.preset ?? 'strict';
    const optIn=take.allowExperimental ?? false;
    const final=take.heads.get('log_probs');
    const early=take.heads.get('inter1_log_probs');
    const timing=take.heads.get('timing_log_probs');
    const gem=take.heads.get('gem');
    const burst=take.heads.get('attr_qalqalah');
    const canAlign=readHead(timing,vocabularySize) && timing.frames>=path.length
        && timing.frames*path.length<=3_000_000;
    const spans=canAlign?alignQuranLabTiming(timing,path,words):null;
    function add(finding: QuranLabFinding) {
        const span=spans?.[finding.unit];
        diagnosis.findings.push(span?{...finding,fromMs:span.from*QURAN_LAB_TIMING_MS,toMs:span.to*QURAN_LAB_TIMING_MS}:finding);
    }

    const thresholds = new Map<SiteClass,{limit:number;weight:number;experimental:boolean}>();
    const fusion=params.fusion;
    const clip=fusion?.clip;
    if (fusion?.heads?.join(',')==='log_probs,inter1_log_probs' && fusion.inter1_prep?.includes('merged into blank')
        && isFiniteNumber(clip?.[0]) && isFiniteNumber(clip?.[1]) && clip[0] < clip[1]) {
        for (const check of calibration?.classes||[]) {
            if (take.liveVowel!==undefined && check!=='vowel_sub' && check!=='vowel_del') continue;
            const entry=params.sites?.[check];
            const limit=entry?.thresholds?.[preset],weight=fusion.a?.[check]??fusion.a?.default;
            if (allows(entry,optIn)&&isFiniteNumber(limit)&&isFiniteNumber(weight)&&weight>=0&&weight<=1) {
                thresholds.set(check,{limit,weight,experimental:entry?.status!=='validated'});
            }
        }
        if (thresholds.size && readHead(final,vocabularySize) && readHead(early,vocabularySize)
            && final.frames===early.frames && final.frames>=path.length && final.frames*path.length<=1_000_000) {
            const a=likelihoods(final,path,false),b=likelihoods(early,path,true);
            if (isFiniteNumber(a.base)&&isFiniteNumber(b.base)) {
                diagnosis.checks.push(...Array.from(thresholds.keys()).filter(check => check !== 'cons_sub' && check !== 'cons_del'));
                for (let i=0;i<path.length;i++) {
                    if (!consonant(path[i]) || take.liveVowel!==undefined && i+1!==take.liveVowel) continue;
                    const bestByClass=new Map<SiteClass,{editing:Alternative;value:number}>();
                    for (const editing of siteAlternatives(path,i)) {
                        const threshold=thresholds.get(editing.check);
                        if (!threshold) continue;
                        const llrA=a.alternative(editing)-a.base, llrB=b.alternative(editing)-b.base;
                        const fused=threshold.weight*llrA+(1-threshold.weight)*llrB;
                        const value=Math.max(clip[0],Math.min(clip[1],Number.isNaN(fused)?-30:fused));
                        if (value>threshold.limit && value>(bestByClass.get(editing.check)?.value??negativeInfinity)) {
                            bestByClass.set(editing.check,{editing,value});
                        }
                    }
                    let best:{editing:Alternative;value:number}|undefined;
                    for (const check of thresholds.keys()) {
                        const found=bestByClass.get(check);
                        if (found&&(!best||found.value>best.value)) best=found;
                    }
                    const edit=best?.editing;
                    if (!edit || edit.check==='cons_sub' || edit.check==='cons_del') continue;
                    const unit=edit.remove?edit.position:i;
                    add({kind:edit.check==='long_to_short'||edit.check==='short_to_long'?'madd':'haraka',
                        check:edit.check, unit, word:words[unit], experimental:thresholds.get(edit.check)!.experimental,
                        expected:edit.remove?path[unit]:undefined, heard:edit.replacement});
                }
            }
        }
    }

    const annotations=take.annotations;
    const rules=createQuranLabTimingChecks(take.calibration,take.context,preset,{
        madd:optIn,qalqalah:take.timingRules?.qalqalah??optIn,
    });
    if (take.timingRules?.madd!==false&&annotations&&spans&&rules.minShortVowels!==undefined) {
        const lengths=spans.filter((_,i)=>shortVowel(path[i])).map(span=>span.to-span.from).sort((a,b)=>a-b);
        if (lengths.length>=rules.minShortVowels) {
            const middle=lengths.length>>1;
            const median=lengths.length%2?lengths[middle]:(lengths[middle-1]+lengths[middle])/2;
            const sites=annotations.lengthening.slice();
            const lastVowel=path.length-2;
            if (longVowel(path[lastVowel])&&consonant(path[lastVowel+1])&&words[lastVowel]===words[lastVowel+1]
                && !sites.some(site=>site.unit===lastVowel)) sites.push({unit:lastVowel,class:'free',scoring:[2,4,6]});
            for (const site of sites) {
                if (!longVowel(path[site.unit]) || !site.scoring.length) continue;
                const atStop=site.unit===lastVowel&&consonant(path[lastVowel+1])&&words[lastVowel]===words[lastVowel+1];
                const atFreeStop=atStop&&site.class==='fixed2';
                const kind=atFreeStop?'free':site.class, expected=atFreeStop?[2,4,6]:site.scoring;
                const span=spans[site.unit], rate=(span.to-span.from)/median;
                const result=rules.madd(kind,expected,rate);
                if (!result) continue;
                if (!diagnosis.checks.includes('madd')) diagnosis.checks.push('madd');
                if (!result.valid) add({kind:'madd',check:'madd',unit:site.unit,word:words[site.unit],expected:path[site.unit],
                    experimental:result.experimental,counts:expected,heard:result.heard});
            }
        }
    }

    const gemination=params.gemination;
    const tau=gemination?.preset_tau?.[preset]??gemination?.tau;
    if (annotations&&spans&&allows(gemination,optIn)&&isFiniteNumber(tau)&&tau>=0&&tau<=1&&readHead(gem,2)&&gem.frames===timing?.frames) {
        for (const i of annotations.geminate) {
            if (!consonant(path[i])) continue;
            const span=spans[i];
            let held=0;
            for (let frame=span.from;frame<span.to;frame++) held+=emission(gem,frame,1);
            const probability=held/(span.to-span.from);
            if (!isFiniteNumber(probability)||probability<0||probability>1) continue;
            if (!diagnosis.checks.includes('gemination')) diagnosis.checks.push('gemination');
            if (probability<tau) add({kind:'shadda',check:'gemination',unit:i,word:words[i],experimental:gemination?.status!=='validated'});
        }
    }

    if (take.timingRules?.qalqalah!==false && spans && readHead(burst,3) && burst.frames===timing?.frames) {
        path.forEach((unit,i) => {
            if (!qalqalahUnits.includes(unit) || vowel(path[i+1])) return;
            // Read the release calibration's window after the aligned consonant.
            const start = spans[i].to+2, end = Math.min(start+12,burst.frames);
            if (start>=end) return;
            let total = 0;
            for (let frame=start; frame<end; frame++) total += emission(burst,frame,1)+emission(burst,frame,2);
            const result=rules.qalqalah(total/(end-start));
            if (!result) return;
            if (!diagnosis.checks.includes('qalqalah')) diagnosis.checks.push('qalqalah');
            if (!result.valid) add({kind:'qalqalah',check:'qalqalah',unit:i,word:words[i],expected:unit,experimental:result.experimental});
        });
    }

    if (canAlign || (readHead(final,vocabularySize)&&readHead(early,vocabularySize))) diagnosis.status='insufficient';
    if (diagnosis.checks.length) diagnosis.status='checked';
    return diagnosis;
}
