import {CHAPTERS,PAGE_MANIFEST,quranWordAudioUrl,type InteractivePage,type MushafWord} from '../../lib/interactiveMushaf/model';
import {loadFrenchWords} from '../../lib/interactiveMushaf/french';
import {getJuzForPage} from '../../data/juzData';
import {loadLocalRecallTajwid, recallVerseTajwid, recallWordSegments} from './localRecallTajwid';

// In these four verses the on-device recognizer splits a word differently from QCF.
// Verified against Quran.com's word positions for mushaf 19. The indicated
// printed word spans two successive tokens in the bundled Tilawa reference.
const joinedWords: Record<string,number> = {'2:181':3,'8:6':4,'13:37':8,'37:130':3};
export function recognitionRange(verseKey:string, position:number): [number,number] {
    const join=joinedWords[verseKey];
    if(!join || position<join) return [position,position];
    if(position===join) return [position,position+1];
    return [position+1,position+1];
}
export function printedRecallWord(verseKey: string, token: number) {
    const join = joinedWords[verseKey];
    return join && token > join ? token - 1 : token;
}
export async function localRecallPage(page:number):Promise<InteractivePage>{
    const layout=PAGE_MANIFEST[page],juz=getJuzForPage(page)?.number??1;
    const words:MushafWord[]=[];
    const surahs=[...new Set(layout.verseKeys.map(key=>Number(key.split(':')[0])))];
    const tajwidReady=loadLocalRecallTajwid();
    const sources=new Map(await Promise.all(surahs.map(async s=>{
        const res=await fetch('/tilawa/v2/reference/surah-'+s+'.json');
        if(!res.ok)throw Error('Texte local indisponible');
        return [s,{rows:await res.json() as string[][],fr:await loadFrenchWords(s).catch(()=>({} as Record<string,string>))}] as const;
    })));
    const tajwid=await tajwidReady;
    const annotations=new Map(layout.verseKeys.map(key=>{
        const [s,a]=key.split(':').map(Number);
        return [key,recallVerseTajwid(tajwid,s,a,sources.get(s)!.rows[a-1])];
    }));
    const verses=layout.verseKeys.map(verseKey=>{
        const [s,a]=verseKey.split(':').map(Number),row=sources.get(s)!.rows[a-1];
        return {number:CHAPTERS[s-1].offset+a,numberInSurah:a,surah:s,page,juz,hizbQuarter:1,text:row.join(' ')};
    });
    for(const [line,keys] of Object.entries(layout.lines)){
        for(const key of keys){
            const [s,a,p]=key.split(':').map(Number),v=sources.get(s)!,row=v.rows[a-1];
            const verseKey=s+':'+a,[first,last]=recognitionRange(verseKey,p);
            const end=first===row.length+1;
            const text=end?String(a):row.slice(first-1,last).join(' ');
            if(!text)throw Error('Mot indisponible');
            const tajweedSegments=end?[{text,rule:null}]:recallWordSegments(row,annotations.get(verseKey)!,first-1,last-1);
            const rules=[...new Set(tajweedSegments.flatMap(segment=>segment.rule?[segment.rule]:[]))];
            words.push({key,verseKey,position:p,kind:end?'end':'word',line:Number(line),text,glyph:'',audio:end?null:quranWordAudioUrl(verseKey,p),french:v.fr[key]||null,transliteration:null,rules,tajweedSegments});
        }
    }
    return {page,words,verses,layout:layout.layout};
}
