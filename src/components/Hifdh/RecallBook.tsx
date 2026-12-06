import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {MemoryWordSheet} from './MemoryWordSheet';
import {localRecallPage,recognitionRange} from './localRecallPage';
import {memoryPaperTheme,useMemoryEdition} from './memoryEdition';
import {startsHizbQuarter} from './memoryHizb';
import {loadInteractivePage} from '../../lib/interactiveMushaf/service';
import {pageForVerse,PAGE_MANIFEST,type MushafWord} from '../../lib/interactiveMushaf/model';
import {FacingPage,type PageWordState} from '../Mushaf/InteractiveTajweed/FacingPage';
import {readerPageScale,readerShowsSpread,READER_BASE_ZOOM,READER_PAPER_WIDTH} from '../Mushaf/InteractiveTajweed/readerPageScale';
import type {ReturnTypeOfLayout} from '../Pupitre/Pupitre';
import '../Mushaf/InteractiveTajweed/InteractiveTajweedPage.css';

export function RecallBook({surah,ayah,state,layout,onVerse,onHint,busy,onStudy,onNavigate,onSpread,onListenWords,onPlayFromWord,onSelectStart,activeWord,practiceVerse,practiceWord}:{
    surah:number;ayah:number;state:(w:MushafWord)=>PageWordState;busy:boolean;onVerse:(a:number)=>void;
    layout:ReturnTypeOfLayout;
    onHint:(a:number,w:number)=>void;onStudy:()=>Promise<void>;onNavigate:(s:number,a:number)=>void;onSpread:(v:boolean)=>void;
    onListenWords:(s:number,a:number,start:number,end:number,count:number)=>void;
    onPlayFromWord:(s:number,a:number,position:number)=>void;
    onSelectStart?: (word: MushafWord) => void;
    activeWord: string | null;
    practiceVerse: string | null;
    practiceWord: number;
}){
    const page=pageForVerse(surah,ayah)||1, box=useRef<HTMLDivElement>(null),gesture=useRef<{x:number;y:number}|null>(null);
    const [size,setSize]=useState({width:0,height:0});
    const [selection,select]=useState<{words:MushafWord[];pos:number;openOnPage:number}|null>(null);
    const consumeClick=useRef(false), studyRequest=useRef(0);
    const {paper:paperChoice,hizb,seal}=useMemoryEdition(s=>s.options);
    const paper=memoryPaperTheme(paperChoice);
    const landscape=layout.device.width>layout.device.height;
    // The Duo's inner display also exceeds the spread threshold in portrait.
    const double=landscape&&readerShowsSpread(size.width,size.height,layout.layout,layout.choice,false,landscape);
    const gutter=double?Math.min(26,Math.max(14,size.width*.024)):0;
    const scale=readerPageScale(size.width,size.height,double,false,READER_BASE_ZOOM,'text',page,gutter);
    const paperWidth=READER_PAPER_WIDTH*scale*(double?2:1);
    const paperInset=Math.max(0,paperWidth+gutter-size.width)/(2*scale);
    useLayoutEffect(()=>{
        const el=box.current;if(!el)return;
        const observer=new ResizeObserver(([entry])=>{
            const {width,height}=entry.contentRect;
            setSize(previous=>previous.width===width&&previous.height===height?previous:{width,height});
        });
        observer.observe(el);
        return()=>observer.disconnect();
    },[]);
    useLayoutEffect(()=>onSpread(double),[double,onSpread]);
    useLayoutEffect(()=>{
        const reader=box.current;
        if (!reader) return;
        const align=()=>{
            const frame=reader.getBoundingClientRect();
            const target=reader.querySelector('[data-audio-word="true"]')
                ?? (practiceVerse && (reader.querySelector('[data-pronunciation-word="true"]')
                    ?? reader.querySelector('[data-reciting-word="true"]')
                    ?? reader.querySelector('[data-recitation-start="true"], .iq-word-tracked')
                    ?? reader.querySelector('[data-word-key="'+practiceVerse+':1"]')));
            if (!target) return;
            const word=target.getBoundingClientRect();
            const bottomMargin=Math.min(72, frame.height*0.2);
            if (word.top<frame.top+8 || word.bottom>frame.bottom-bottomMargin) {
                const nextTop=Math.max(0, reader.scrollTop+word.top-frame.top-Math.max(0,(frame.height-word.height)*0.38));
                if (typeof reader.scrollTo==='function') {
                    reader.scrollTo({ top: nextTop, behavior: 'smooth' });
                } else {
                    reader.scrollTop=nextTop;
                }
            }
        };
        align();
        if (!practiceVerse && !activeWord) return;
        const rendered = new MutationObserver(align);
        rendered.observe(reader, { childList: true, subtree: true });
        return ()=>rendered.disconnect();
    },[activeWord,page,practiceVerse,practiceWord,layout.layout,size.height]);
    useEffect(()=>()=>{studyRequest.current+=1;},[page]);
    const selected=selection?.openOnPage===page?selection:null;
    const first=double&&page%2===0?page-1:page, pages=double?[first,first+1]:[first];
    function tap(w:MushafWord) {
        if (busy) return;
        if (onSelectStart) {
            if (w.kind === 'word') onSelectStart(w);
            return;
        }
        const [s,a]=w.verseKey.split(':').map(Number);
        if(state(w).masked){const [lo,hi]=recognitionRange(w.verseKey,w.position);for(let n=lo;n<=hi;n++)onHint(a,n);return;}
        onPlayFromWord(s,a,w.kind==='end'?1:w.position);
    }
    async function openWord(pageNumber:number,w:MushafWord,verse:MushafWord[]){
        if(busy||!verse.length||state(w).masked)return;
        const [s,a]=w.verseKey.split(':').map(Number);
        const request=++studyRequest.current;
        await onStudy();
        const versePage=pageForVerse(s,a)||pageNumber;
        const extraPages=[pageNumber-1,pageNumber+1].filter(n=>PAGE_MANIFEST[n]?.verseKeys.includes(w.verseKey));
        const extraWords=await Promise.all(extraPages.map(async n=>{
            try {
                const data=await localRecallPage(n);
                return data.words.filter(item=>item.verseKey===w.verseKey&&item.kind==='word');
            } catch {
                const data=await loadInteractivePage(n).catch(()=>null);
                return data?.words.filter(item=>item.verseKey===w.verseKey&&item.kind==='word')||[];
            }
        }));
        if (request!==studyRequest.current) return;
        // Don't move the physical page when opening a verse shared by two pages.
        if(!onSelectStart && s===surah && versePage===page)onVerse(a);
        select({words:[...extraWords.flat(),...verse].sort((x,y)=>x.position-y.position),pos:w.kind==='end'?1:w.position,openOnPage:page});
    }
    return <div ref={box} className="memory-book iq-framing-text" dir="rtl" data-spread={double} data-scroll-key="memory-pages"
        style={{'--iq-paper-inset':paperInset+'px'} as CSSProperties}
        onPointerDown={e=>{gesture.current={x:e.clientX,y:e.clientY};consumeClick.current=false;}}
        onPointerCancel={()=>{gesture.current=null;}}
        onPointerUp={e=>{const p=gesture.current;gesture.current=null;if(!p||busy)return;
            const dx=e.clientX-p.x,dy=e.clientY-p.y;if(Math.abs(dx)<55||Math.abs(dx)<Math.abs(dy)*1.5)return;
            consumeClick.current=true;const next=dx>0?pages[pages.length-1]+1:first-1;
            const key=PAGE_MANIFEST[next]?.verseKeys[0];if(key){const [s,a]=key.split(':').map(Number);onNavigate(s,a);}
        }} onClickCapture={e=>{if(consumeClick.current){consumeClick.current=false;e.stopPropagation();}}}>
        <div className="memory-spread" style={{gap:gutter}}>
            {size.width>0&&size.height>0&&pages.map(n=><FacingPage key={n} page={n} paper={paper} scale={scale}
                mode="memorisation" wordState={state} glyphAppearance={{seal}}
                showHizbMark={w=>hizb&&w.position===1&&(startsHizbQuarter(w.verseKey)??0)>1}
                onWord={tap} onVerse={(_,word,verse)=>void openWord(n,word,verse)}/>)}
        </div>
        {selected&&<MemoryWordSheet key={selected.words[0].verseKey} verse={selected.words} initial={selected.pos} close={()=>select(null)} start={onNavigate} onListenWords={onListenWords}/>}
    </div>;
}
