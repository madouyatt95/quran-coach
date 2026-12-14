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

export function RecallBook({surah,ayah,state,layout,onVerse,onHint,busy,onReviewHold,onStudy,onNavigate,onSpread,onListenWords,onPlayFromWord,onSelectStart,activeWord,practiceVerse,practiceWord,autoZoom}:{
    surah:number;ayah:number;state:(w:MushafWord)=>PageWordState;busy:boolean;onVerse:(a:number)=>void;
    layout:ReturnTypeOfLayout;
    onHint:(a:number,w:number)=>void;onStudy:()=>Promise<void>;onNavigate:(s:number,a:number)=>void;onSpread:(v:boolean)=>void;
    onListenWords:(s:number,a:number,start:number,end:number,count:number)=>void;
    onPlayFromWord:(s:number,a:number,position:number)=>void;
    onReviewHold?: (word: MushafWord) => boolean;
    onSelectStart?: (word: MushafWord) => void;
    activeWord: string | null;
    practiceVerse: string | null;
    practiceWord: number;
    autoZoom?: number;
}){
    const page=pageForVerse(surah,ayah)||1, box=useRef<HTMLDivElement>(null),gesture=useRef<{x:number;y:number}|null>(null);
    const [size,setSize]=useState({width:0,height:0});
    const [reflowZoom,setReflowZoom]=useState(1);
    const zoomRef=useRef(1);
    const pinchRef=useRef<{dist:number;zoom:number;anchorRatio:number;midOffsetY:number;raf:number}|null>(null);
    const suppressUntilRef=useRef(0);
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
    const reflowWidth=Math.max(260,Math.floor((size.width-(double?gutter:0)-12)/(double?2:1)));
    useEffect(()=>{zoomRef.current=reflowZoom;},[reflowZoom]);
    const prevAutoZoomRef = useRef<number | undefined>(undefined);
    useEffect(()=>{
        const prev = prevAutoZoomRef.current;
        prevAutoZoomRef.current = autoZoom;
        if (autoZoom && autoZoom > 1) {
            zoomRef.current = autoZoom;
            setReflowZoom(autoZoom);
        } else if (prev && prev > 1 && (!autoZoom || autoZoom <= 1)) {
            zoomRef.current = 1;
            setReflowZoom(1);
        }
    },[autoZoom]);
    useEffect(()=>{
        const el=box.current;
        if (!el) return;
        const distOf=(t0:Touch,t1:Touch)=>Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
        const clampZoom=(z:number)=>Math.min(2.8,Math.max(1,Math.round(z*100)/100));
        const applyZoom=(next:number,anchorRatio?:number,midOffsetY?:number)=>{
            zoomRef.current=next;
            setReflowZoom(next);
            if (anchorRatio!==undefined && midOffsetY!==undefined) {
                requestAnimationFrame(()=>{
                    const node=box.current;
                    if (!node) return;
                    if (anchorRatio<=0) {
                        node.scrollTop=0;
                        return;
                    }
                    const maxScroll=Math.max(0,node.scrollHeight-node.clientHeight);
                    if (maxScroll>0) {
                        node.scrollTop=Math.max(0,Math.min(maxScroll,anchorRatio*node.scrollHeight-midOffsetY));
                    }
                });
            }
        };
        const onTouchStart=(e:TouchEvent)=>{
            if (e.touches.length===2) {
                gesture.current=null;
                const d=distOf(e.touches[0],e.touches[1]);
                const rect=el.getBoundingClientRect();
                const midY=(e.touches[0].clientY+e.touches[1].clientY)/2-rect.top;
                const totalH=Math.max(1,el.scrollHeight);
                const keepTop = el.scrollTop < 12;
                pinchRef.current={dist:Math.max(10,d),zoom:zoomRef.current,anchorRatio:keepTop?0:(el.scrollTop+midY)/totalH,midOffsetY:midY,raf:0};
                suppressUntilRef.current=Date.now()+400;
            }
        };
        const onTouchMove=(e:TouchEvent)=>{
            const p=pinchRef.current;
            if (!p || e.touches.length!==2) return;
            e.preventDefault();
            const d=distOf(e.touches[0],e.touches[1]);
            const next=clampZoom(p.zoom*(d/p.dist));
            suppressUntilRef.current=Date.now()+320;
            if (!p.raf) {
                p.raf=requestAnimationFrame(()=>{
                    p.raf=0;
                    applyZoom(next,p.anchorRatio,p.midOffsetY);
                });
            }
        };
        const onTouchEnd=(e:TouchEvent)=>{
            const p=pinchRef.current;
            if (!p) return;
            if (e.touches.length<2) {
                if (p.raf) cancelAnimationFrame(p.raf);
                pinchRef.current=null;
                suppressUntilRef.current=Date.now()+280;
                if (zoomRef.current<=1.06) applyZoom(1);
            }
        };
        const onWheel=(e:WheelEvent)=>{
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const rect=el.getBoundingClientRect();
            const midY=e.clientY-rect.top;
            const totalH=Math.max(1,el.scrollHeight);
            const anchorRatio=el.scrollTop<12?0:(el.scrollTop+midY)/totalH;
            const next=clampZoom(zoomRef.current*(1-e.deltaY*0.008));
            applyZoom(next<=1.03?1:next,anchorRatio,midY);
        };
        const blockWebKitGesture=(e:Event)=>{e.preventDefault();};
        el.addEventListener('touchstart',onTouchStart,{passive:true});
        el.addEventListener('touchmove',onTouchMove,{passive:false});
        el.addEventListener('touchend',onTouchEnd,{passive:true});
        el.addEventListener('touchcancel',onTouchEnd,{passive:true});
        el.addEventListener('wheel',onWheel,{passive:false});
        el.addEventListener('gesturestart',blockWebKitGesture,{passive:false});
        el.addEventListener('gesturechange',blockWebKitGesture,{passive:false});
        return ()=>{
            if (pinchRef.current?.raf) cancelAnimationFrame(pinchRef.current.raf);
            el.removeEventListener('touchstart',onTouchStart);
            el.removeEventListener('touchmove',onTouchMove);
            el.removeEventListener('touchend',onTouchEnd);
            el.removeEventListener('touchcancel',onTouchEnd);
            el.removeEventListener('wheel',onWheel);
            el.removeEventListener('gesturestart',blockWebKitGesture);
            el.removeEventListener('gesturechange',blockWebKitGesture);
        };
    },[]);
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
    },[activeWord,page,practiceVerse,practiceWord,layout.layout,size.height,reflowZoom]);
    useEffect(()=>()=>{studyRequest.current+=1;},[page]);
    const selected=selection?.openOnPage===page?selection:null;
    const first=double&&page%2===0?page-1:page, pages=double?[first,first+1]:[first];
    function tap(w:MushafWord) {
        if (busy || Date.now() < suppressUntilRef.current) return;
        if (onSelectStart) {
            if (w.kind === 'word') onSelectStart(w);
            return;
        }
        const [s,a]=w.verseKey.split(':').map(Number);
        if(state(w).masked){const [lo,hi]=recognitionRange(w.verseKey,w.position);for(let n=lo;n<=hi;n++)onHint(a,n);return;}
        onPlayFromWord(s,a,w.kind==='end'?1:w.position);
    }
    async function openWord(pageNumber:number,w:MushafWord,verse:MushafWord[]){
        if(Date.now()<suppressUntilRef.current||!verse.length||state(w).masked)return;
        if(w.kind==='word' && onReviewHold?.(w))return;
        if(busy)return;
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
    return <div ref={box} className="memory-book iq-framing-text" dir="rtl" data-spread={double} data-reflow={reflowZoom>1.01?'true':undefined} data-scroll-key="memory-pages"
        style={{'--iq-paper-inset':paperInset+'px'} as CSSProperties}
        onPointerDown={e=>{if(pinchRef.current||Date.now()<suppressUntilRef.current)return;gesture.current={x:e.clientX,y:e.clientY};consumeClick.current=false;}}
        onPointerCancel={()=>{gesture.current=null;}}
        onPointerUp={e=>{const p=gesture.current;gesture.current=null;if(!p||busy||pinchRef.current||Date.now()<suppressUntilRef.current)return;
            const dx=e.clientX-p.x,dy=e.clientY-p.y;if(Math.abs(dx)<55||Math.abs(dx)<Math.abs(dy)*1.5)return;
            consumeClick.current=true;const next=dx>0?pages[pages.length-1]+1:first-1;
            const key=PAGE_MANIFEST[next]?.verseKeys[0];if(key){const [s,a]=key.split(':').map(Number);onNavigate(s,a);}
        }} onClickCapture={e=>{if(consumeClick.current||Date.now()<suppressUntilRef.current){consumeClick.current=false;e.stopPropagation();}}}>
        {reflowZoom>1.01&&<button type="button" className="memory-zoom-pill" dir="ltr" aria-label="Revenir à la page 15 lignes" onClick={e=>{e.stopPropagation();zoomRef.current=1;setReflowZoom(1);if(box.current)box.current.scrollTo?.({top:0,behavior:'smooth'});}}>
            <span>{reflowZoom.toFixed(1)}×</span>
            <span aria-hidden="true">↺</span>
        </button>}
        <div className="memory-spread" style={{gap:gutter}}>
            {size.width>0&&size.height>0&&pages.map(n=><FacingPage key={n} page={n} paper={paper} scale={scale}
                mode="memorisation" wordState={state} glyphAppearance={{seal}}
                reflowZoom={reflowZoom} reflowWidth={reflowWidth}
                showHizbMark={w=>hizb&&w.position===1&&(startsHizbQuarter(w.verseKey)??0)>1}
                onWord={tap} onVerse={(_,word,verse)=>void openWord(n,word,verse)}/>)}
        </div>
        {selected&&<MemoryWordSheet key={selected.words[0].verseKey} verse={selected.words} initial={selected.pos} close={()=>select(null)} start={onNavigate} onListenWords={onListenWords}/>}
    </div>;
}
