import {useState,useEffect} from 'react';
import {CHAPTERS,PAGE_MANIFEST} from '../../lib/interactiveMushaf/model';
import {JUZ_DATA} from '../../data/juzData';
import {Search} from 'lucide-react';

const normalize=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u06d6-\u06edـ]/g,'').replace(/ٱ/g,'ا').toLowerCase();
export function MemoryPassage({surah,ayah,end,page,onGo}:{surah:number;ayah:number;end:number;page:number;onGo:(s:number,a:number,end?:number)=>void}){
    const [chapter,setChapter]=useState(surah),[first,setFirst]=useState(ayah),[last,setLast]=useState(end),[q,setQ]=useState(''),[n,setPage]=useState(page);
    const [index,setIndex]=useState<{s:number;a:number;w:string[]}[]>([]),[error,fail]=useState(false);
    const needle=normalize(q.trim()),arabic=/[\u0621-\u064a]/.test(needle);
    useEffect(()=>{if(!arabic||index.length)return;const ctrl=new AbortController();fail(false);
        void fetch('/tilawa/v2/reference/ref-v3.json',{signal:ctrl.signal}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(r=>{if(!ctrl.signal.aborted)setIndex(r.ayahs);}).catch(()=>{if(!ctrl.signal.aborted)fail(true);});
        return()=>ctrl.abort();
    },[arabic,index.length]);
    const results=[];if(needle.length>1&&arabic){for(const row of index){if(normalize(row.w.join(' ')).includes(needle)){results.push(row);if(results.length===12)break;}}}
    const matches=needle?CHAPTERS.filter(c=>[c.latin,c.name,String(c.id)].some(v=>normalize(v).includes(needle))).slice(0,12):[];
    function goPage(p:number){const key=PAGE_MANIFEST[p]?.verseKeys[0];if(key){const [s,a]=key.split(':').map(Number);onGo(s,a);}}
    return <div className="memory-passage">
        <label><span><Search size={16}/> Chercher une sourate ou un mot arabe</span><input type="search" value={q} onChange={e=>setQ(e.target.value)}/></label>
        {needle&&<div>{matches.map(c=><button key={c.id} onClick={()=>onGo(c.id,1)}>{c.id} · {c.latin} <span lang="ar">{c.name}</span></button>)}
        {results.map(r=><button key={r.s+':'+r.a} onClick={()=>onGo(r.s,r.a)}>{r.s}:{r.a} <span dir="rtl" lang="ar">{r.w.join(' ')}</span></button>)}
        {!results.length&&!matches.length&&<p>{error?'Index indisponible.':arabic&&!index.length?'Chargement du texte…':'Aucun résultat.'}</p>}</div>}
        <form onSubmit={e=>{e.preventDefault();onGo(chapter,first,last);}}><label>Sourate<select value={chapter} onChange={e=>{setChapter(+e.target.value);setFirst(1);setLast(Math.min(5,CHAPTERS[+e.target.value-1].count));}}>{CHAPTERS.map(c=><option key={c.id} value={c.id}>{c.id} · {c.latin}</option>)}</select></label>
        <div className="memory-range"><label>Du verset<input type="number" required min={1} max={CHAPTERS[chapter-1].count} value={first||''} onChange={e=>{setFirst(+e.target.value);setLast(Math.max(last,+e.target.value));}}/></label><label>Au verset<input type="number" required min={first||1} max={CHAPTERS[chapter-1].count} value={last||''} onChange={e=>setLast(+e.target.value)}/></label></div><button className="memory-cta">Ouvrir le passage</button></form>
        <label>Juz<select defaultValue="" onChange={e=>goPage(+e.target.value)}><option value="" disabled>Choisir un juz</option>{JUZ_DATA.map(j=><option key={j.number} value={j.startPage}>{j.number} · {j.name}</option>)}</select></label>
        <form onSubmit={e=>{e.preventDefault();goPage(n);}}><label>Page du Mushaf<input type="number" min={1} max={604} required value={n||''} onChange={e=>setPage(+e.target.value)}/></label><button>Ouvrir la page</button></form>
    </div>;
}
