import { alignQuranLabTiming, createQuranLabTimingChecks, qalqalahUnits, QURAN_LAB_TIMING_MS,
    type QuranLabAnnotations, type QuranLabFinding, type QuranLabHead, type QuranLabPreset,
    type TajwidCoachOptions } from '../../lib/quranLabFeedback';
import { isBriefVowel, type HeardSound, type PronunciationChunk, type PronunciationSite } from './pronunciationLive';

export type { TajwidCoachOptions } from '../../lib/quranLabFeedback';
export type TajwidPace = { shortVowels: number[]; twoCountVowels: number[] };
export const tajwidCoachDefaults: TajwidCoachOptions = { madd: true, qalqalah: false };
export const isTimingFinding = (finding: QuranLabFinding) => finding.check === 'madd' || finding.check === 'qalqalah' || finding.check === 'gemination';

const shortVowel = (id: number) => id >= 31 && id <= 33;
const longVowel = (id: number) => id >= 34 && id <= 36;
const vowel = (id: number) => shortVowel(id) || longVowel(id);
const consonant = (id: number) => id >= 2 && id <= 29;
const sameSound = (expected: number, heard: number) => expected === heard || (longVowel(expected) && heard === expected - 3);
const frameAt = (ms: number) => Math.round(ms / QURAN_LAB_TIMING_MS);
const mediumPauseMs = 220;

function median(samples: number[]) {
    if (!samples.length) return 0;
    const sorted = [...samples].sort((a,b)=>a-b);
    return (sorted[sorted.length>>1]+sorted[(sorted.length-1)>>1])/2;
}

function remember(samples: number[], frames: number, limit: number) {
    samples.push(frames);
    if (samples.length>limit) samples.shift();
}

function acousticFrames(classes: number) {
    const rows: Float32Array[] = [];
    return {
        get length() { return rows.length; },
        update(first: number, head?: QuranLabHead) {
            if (head?.classes !== classes || head.frames <= 0 || head.values.length !== head.frames * classes) return;
            const values = head.values instanceof Float32Array ? head.values : Float32Array.from(head.values);
            rows.length = first;
            for (let frame=0; frame<head.frames; frame++) rows.push(values.subarray(frame*classes, (frame+1)*classes));
        },
        slice(first: number, last: number): QuranLabHead | undefined {
            const frames=last-first;
            if (frames<=0 || frames>600 || last>rows.length) return undefined;
            const values=new Float32Array(frames*classes);
            for (let frame=first; frame<last; frame++) {
                if (!rows[frame]) return undefined;
                values.set(rows[frame],(frame-first)*classes);
            }
            return { frames, classes, values };
        },
        burst(from: number, to: number) {
            let sum=0;
            for (let i=from; i<to; i++) {
                if (!rows[i]) return undefined;
                sum+=rows[i][1]+rows[i][2];
            }
            return to>from ? sum/(to-from) : undefined;
        },
    };
}

type TimedWord = { sites: PronunciationSite[]; sounds: HeardSound[]; before?: HeardSound; after?: HeardSound; stopped: boolean };
type Result = { checked: boolean; finding?: QuranLabFinding; pending?: true };

export function createTajwidTimingCoach(calibration: unknown, context: string, preset: QuranLabPreset, settings: TajwidCoachOptions, pace: TajwidPace) {
    const checks=createQuranLabTimingChecks(calibration,context,preset,{madd:false,qalqalah:settings.qalqalah});
    const sensitiveMadd=createQuranLabTimingChecks(calibration,context,'very_sensitive',{madd:false,qalqalah:false});
    const timing=acousticFrames(38), qalqalah=acousticFrames(3), gem=acousticFrames(2);
    const countedShort=new WeakSet<PronunciationSite>(), countedTwo=new WeakSet<PronunciationSite>();
    let throughMs=0;
    function update(chunk: PronunciationChunk) {
        // firstFrame counts 40 ms decoder frames. Both timing heads use 20 ms frames.
        timing.update(chunk.firstFrame*2,chunk.timing);
        qalqalah.update(chunk.firstFrame*2,chunk.qalqalah);
        gem.update(chunk.firstFrame*2,chunk.gem);
        throughMs=chunk.endMs ?? timing.length*QURAN_LAB_TIMING_MS;
    }

    function align(word: TimedWord, checkingQalqalah = false) {
        const { sounds, before, after }=word;
        const sites=word.sites.slice(0,sounds.length);
        if (!sounds.length || sites.length!==sounds.length || sounds.some((sound,i)=>(sound.confidence??0)<.8
            || !(sameSound(sites[i].id,sound.id) || checkingQalqalah && isBriefVowel(sites[i].id,sound,sounds[i+1])))) return;
        const units=sites.map(site=>site.id);
        const wordNumbers=sites.map(site=>site.word);
        const start=frameAt(sounds[0].firstMs), end=frameAt(sounds[sounds.length-1].lastMs);
        const first=Math.max(0,start-2,before ? Math.min(start,frameAt(before.lastMs)+1) : 0);
        const last=Math.min(timing.length,end+4,after ? Math.max(end+1,frameAt(after.firstMs)) : timing.length);
        const local=timing.slice(first,last);
        const spans=local&&alignQuranLabTiming(local,units,wordNumbers);
        if (!spans) return;
        spans.forEach((span,i)=>{
            const site=sites[i];
            if (!shortVowel(site.id) || countedShort.has(site)) return;
            countedShort.add(site);
            remember(pace.shortVowels,span.to-span.from,24);
        });
        return { first, sites, units, wordNumbers, spans };
    }

    function assess(word: TimedWord, aligned: ReturnType<typeof align>, annotations?: QuranLabAnnotations,
        target?: QuranLabFinding, final = false): Result {
        if (!aligned) return { checked:false };
        const { after, stopped }=word;
        const { first, sites, units, wordNumbers, spans }=aligned;
        const needed=checks.minShortVowels;
        const short=needed!==undefined&&pace.shortVowels.length>=needed ? median(pace.shortVowels) : 0;
        let checked=false, pending=false;
        let releaseSpans: typeof spans | undefined;
        for (const [index, site] of sites.entries()) {
            if (target && target.unit!==site.unit) continue;
            const following=sites[index+1]?.id ?? after?.id;
            const span=spans[index];
            const base={ unit:site.unit, word:site.word, expected:site.id,
                fromMs:(first+span.from)*QURAN_LAB_TIMING_MS, toMs:(first+span.to)*QURAN_LAB_TIMING_MS };
            if (target?.check === 'gemination') {
                const result = checks.gemination(gem.slice(first + span.from, first + span.to),target.experimental);
                if (!result) return { checked:false };
                return result.valid ? { checked:true } : { checked:true, finding:{ ...target, ...base } };
            }
            if (settings.madd && longVowel(site.id) && (!target || target.check==='madd')) {
                const note=annotations?.lengthening.find(note=>note.unit===site.unit);
                const atStop=stopped && index===sites.length-2 && consonant(sites[index+1].id);
                if (note || atStop) {
                    // A fixed two-count vowel before the final consonant may lengthen at a stop.
                    const freeStop=atStop && !target?.counts && (!note || note.class==='fixed2');
                    const counts=target?.counts ?? (freeStop ? [2,4,6] : note?.scoring??[]);
                    if (!short) {
                        if (needed!==undefined && counts.length) pending=true;
                        continue;
                    }
                    const kind=freeStop?'free':note?.class??'free';
                    const elapsed=span.to-span.from;
                    const ratio=elapsed/short;
                    let result=checks.madd(kind,counts,ratio);
                    if (result?.valid && kind==='fixed2' && counts.length===1 && counts[0]===2) {
                        const sensitive=sensitiveMadd.madd(kind,counts,ratio);
                        const typical=median(pace.twoCountVowels);
                        // Use the signed sensitive cut only for a clear outlier
                        // against the same recitation's measured two-count vowels.
                        if (sensitive && !sensitive.valid && typical && elapsed>=36 && elapsed>=typical*3) {
                            result={ ...sensitive, experimental:true };
                        } else if (!typical && sensitive && !sensitive.valid && elapsed>=36 && !final) {
                            pending=true;
                        } else if (sensitive?.valid && !countedTwo.has(site)) {
                            countedTwo.add(site);
                            remember(pace.twoCountVowels,elapsed,12);
                        }
                    }
                    if (result) {
                        checked=true;
                        if (!result.valid) return { checked, finding:{ ...base, kind:'madd', check:'madd', counts,
                            heard:result.heard, experimental:result.experimental } };
                    }
                }
            }
            if (settings.qalqalah && qalqalahUnits.includes(site.id) && !vowel(following??0) && (!target || target.check==='qalqalah')) {
                if (!releaseSpans && after && !stopped && (after.confidence??0)>=.85) {
                    // A release between words can extend past the decoder's
                    // last frame for the word. Anchor its end on the next sound.
                    const edge=timing.slice(first,Math.min(timing.length,frameAt(after.lastMs)+4));
                    const anchored=edge&&alignQuranLabTiming(edge,[...units,after.id],[...wordNumbers,site.word+1]);
                    const neighbour=anchored?.at(-1);
                    if (anchored && neighbour && Math.abs(first+neighbour.from-frameAt(after.firstMs))<=5) releaseSpans=anchored;
                }
                const release = releaseSpans?.[index] ?? span;
                // Check the calibrated window at both alignments, allowing
                // one 40 ms decoder frame of uncertainty about the release.
                const ends=new Set([span.to-2,span.to,span.to+2,release.to]);
                const measurements=[...ends].map(end=>{
                    const from=first+end+2;
                    const to=final?Math.min(from+12,qalqalah.length):from+12;
                    return qalqalah.burst(from,to);
                });
                const available=measurements.filter(value=>value!==undefined);
                const result=available.length ? checks.qalqalah(Math.max(...available)) : undefined;
                const complete=available.length===measurements.length;
                if (!complete && !result?.valid) pending=true;
                if (result && (result.valid || complete)) {
                    checked=true;
                    if (!result.valid) return { checked, finding:{ ...base, kind:'qalqalah', check:'qalqalah', experimental:result.experimental } };
                }
            }
        }
        return pending ? { checked, pending:true } : { checked };
    }

    function repeat(sites: PronunciationSite[], sounds: HeardSound[], annotations: QuranLabAnnotations | undefined, target: QuranLabFinding,
        final: boolean, after?: HeardSound): Result {
        const actual=sounds.slice(sounds[0]?.id===2 && sounds[1]?.id===31 && sites[0]?.id!==2 ? 2 : 0);
        const wordEnd=actual.at(-1)?.lastMs??0;
        const stopped=final || (after ? after.firstMs-wordEnd : throughMs-wordEnd)>=mediumPauseMs;
        const word={ sites,sounds:actual,after,stopped };
        return assess(word,align(word,target.check==='qalqalah'),annotations,target,final);
    }

    /** A settled word must match the reference at its expected offset, or have a stable neighbour on a shifted offset. */
    function follow(sites: PronunciationSite[]) {
        const words: PronunciationSite[][]=[];
        for (const site of sites) {
            const previous=words.at(-1);
            if (previous?.[0].word===site.word) previous.push(site);
            else words.push([site]);
        }
        const checked=new Set<number>(), found=new Map<number,TimedWord>();
        return (sounds: HeardSound[], minWord: number, annotations?: QuranLabAnnotations, final = false) => {
            let offset=0;
            for (const [wordIndex, word] of words.entries()) {
                const number=word[0].word, canonical=offset;
                offset+=word.length;
                if (number<minWord || checked.has(number)) continue;
                const next=words[wordIndex+1];
                const earlier=sites[canonical-1];
                const hits: TimedWord[]=[];
                for (let start=Math.max(0,canonical-2); start<=canonical+2 && start<sounds.length; start++) {
                    const previous=sounds[start-1];
                    for (const length of shortVowel(word.at(-1)!.id) && word.length>1 ? [word.length,word.length-1] : [word.length]) {
                        const heard=sounds.slice(start,start+length), after=sounds[start+length];
                        const tail=heard.at(-1);
                        if (!tail || heard.length!==length || !heard.every((sound,i)=>sameSound(word[i].id,sound.id) && (sound.confidence??0)>=.8)) continue;
                        const gap=(after?.firstMs??throughMs)-tail.lastMs;
                        const stopped=gap>=mediumPauseMs || (!after && final);
                        if (length<word.length && !stopped) continue;
                        if (start!==canonical && !(after && next && sameSound(next[0].id,after.id))
                            && !(previous && earlier && sameSound(earlier.id,previous.id))) continue;
                        if (!after && gap<mediumPauseMs && !final) continue;
                        hits.push({ sites:word,sounds:heard,before:previous,after,stopped });
                        break;
                    }
                }
                if (hits.length===1) found.set(number,hits[0]);
            }
            for (const [number, word] of found) {
                if (number<minWord || sounds.length && sounds.at(-1)!.lastMs-word.sounds.at(-1)!.lastMs>4500) {
                    found.delete(number);
                }
            }
            // Establish the local pace before applying any duration checks.
            const aligned=[...found].map(([number,word])=>({ number, word, aligned:align(word) }));
            for (const item of aligned) {
                const result=assess(item.word,item.aligned,annotations,undefined,final);
                if (result.finding) return result.finding;
                if (result.checked && !result.pending) {
                    checked.add(item.number);
                    found.delete(item.number);
                }
            }
        };
    }

    return { update, follow, repeat };
}
