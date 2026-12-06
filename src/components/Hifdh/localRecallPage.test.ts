import {readFileSync} from 'node:fs';
import {expect, it, vi} from 'vitest';
import {PAGE_MANIFEST} from '../../lib/interactiveMushaf/model';
import {localRecallPage, printedRecallWord, recognitionRange} from './localRecallPage';
import {loadLocalRecallTajwid, recallVerseTajwid} from './localRecallTajwid';
import {RULES} from '../../lib/interactiveMushaf/ruleLabels';

it('maps every printed word and verse ending to successive local recognition tokens',()=>{
    const references=Array.from({length:114},(_,i):string[][]=>JSON.parse(readFileSync('public/tilawa/v2/reference/surah-'+(i+1)+'.json','utf8')));
    for(const page of Object.values(PAGE_MANIFEST)){
        for(const verseKey of page.verseKeys){
            const [s,a]=verseKey.split(':').map(Number);
            const ref=references[s-1][a-1];
            const keys=Object.values(page.lines).flat().filter(k=>k.startsWith(verseKey+':'));
            const bounds=keys.map(k=>{
                const position=Number(k.split(':')[2]);
                const range=recognitionRange(verseKey,position);
                for(const token of range) expect(printedRecallWord(verseKey,token),k).toBe(position);
                return range;
            });
            const covered=bounds.flatMap(([first,last])=>first===last?[first]:[first,last]);
            expect(covered,verseKey).toEqual(ref.map((_,i)=>i+1).concat(ref.length+1));
        }
    }
});
it.each([['2:181',3],['8:6',4],['13:37',8],['37:130',3]] as const)('aligns the joined word in %s', (key,position)=>{
    expect(recognitionRange(key,position)).toEqual([position,position+1]);
    expect(recognitionRange(key,position+1)).toEqual([position+2,position+2]);
});

it('renders Hafs rule colors from bundled data on opening, study and final pages',async()=>{
    const served=new Set<string>();
    const fetchLocal=vi.fn(async (url:string)=>{
        if(!url.startsWith('/'))throw new Error('Any remote fetch would break the local test');
        served.add(url);
        return new Response(readFileSync('public'+url,'utf8'));
    });
    vi.stubGlobal('fetch',fetchLocal);
    try {
        for(const [page,expected] of [[1,15],[2,25],[3,83],[4,98],[598,67],[604,33]]){
            const result=await localRecallPage(page);
            expect(result.words.filter(word=>word.rules.length),`Page ${page}`).toHaveLength(expected);
            for(const word of result.words){
                expect(word.tajweedSegments.map(segment=>segment.text).join(''),word.key).toBe(word.text);
                for(const rule of word.rules)expect(RULES[rule],word.key).toBeTruthy();
            }
        }
        expect(fetchLocal.mock.calls.filter(([url])=>url==='/data/hafs-tajwid-v1.json')).toHaveLength(1);
        expect(served).toContain('/tilawa/v2/reference/surah-113.json');
        const qadr=await localRecallPage(598);
        expect(qadr.words.find(word=>word.key==='97:1:1')?.tajweedSegments).toEqual([
            {text:'إِ',rule:null}, {text:'نَّ',rule:'ghunnah'}, {text:'آ',rule:'madda_separated'},
        ]);
        const fatiha=await localRecallPage(1);
        expect(fatiha.words.find(word=>word.key==='1:1:3')?.tajweedSegments).toContainEqual({text:'ٰ',rule:'madda_normal'});
        const pack=await loadLocalRecallTajwid();
        expect(pack?.surahs.flat()).toHaveLength(6236);
        expect(pack?.surahs.flat().filter(([,words])=>words.length)).toHaveLength(6173);
        expect(recallVerseTajwid(pack,1,1,['caractères différents']).size).toBe(0);
    } finally { vi.unstubAllGlobals(); }
});
