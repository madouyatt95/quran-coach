import {useReadingSession} from './readingSession';
import {BookRibbon} from './BookRibbon';
import {useReadingBookmarkStore} from '../../../stores/readingBookmarkStore';
import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {CHAPTERS,composePage,lineY,type InteractivePage,type MushafWord} from '../../../lib/interactiveMushaf/model';
import {loadInteractivePage,loadPageFont,pageFontSamples,UNICODE_PAGE_FONT,type PageFont,type PaperTheme} from '../../../lib/interactiveMushaf/service';
import {fontPaletteName,unicodeWord} from '../../../lib/interactiveMushaf/fontResources';
import {MessageSquare} from 'lucide-react';
import {useReaderNotesStore,type ReaderNote} from '../../../stores/readerNotesStore';
import {PageOrnaments} from './PageOrnaments';
import {StudyGlyph,type StudyGlyphAppearance} from './StudyGlyph';
import {qcfStudyPaletteCss,qcfStudyPaletteName,qcfTajwidMask} from './glyphStyle';
import {useStudyPreferences,type StudyMode} from './studyPreferences';
import {useVersePress,type VerseSelection} from '../hooks/useVersePress';
import {READER_PAPER_HEIGHT,READER_PAPER_WIDTH} from './readerPageScale';

export interface PageWordState { masked?:boolean; current?:boolean; framed?:boolean; review?:boolean; colors?:boolean; playing?:boolean; reciting?:boolean; pronunciationFinding?:boolean; recitationStart?:boolean }
interface Props {
    page: number;
    paper: PaperTheme;
    scale: number;
    onWord?: (word: MushafWord, verse: MushafWord[]) => void;
    onVerse?: (selection: VerseSelection, word: MushafWord, words: MushafWord[]) => void;
    onNote?: (note: ReaderNote) => void;
    mode?: StudyMode;
    wordState?: (word: MushafWord) => PageWordState;
    glyphAppearance?: StudyGlyphAppearance;
    showHizbMark?: (word: MushafWord) => boolean;
    showColors?: boolean;
    decorative?: boolean;
    reflowZoom?: number;
    reflowWidth?: number;
}

export function FacingPage({
    page,paper,scale,onWord,onVerse,onNote,mode='lecture',wordState,glyphAppearance,showHizbMark,showColors=true,decorative=false,reflowZoom=1,reflowWidth,
}: Props){
    const [bundle,setBundle]=useState<{data:InteractivePage;font:PageFont;opening:InteractivePage|null;openingFont:PageFont;settled:boolean}|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
    const paperElement=useRef<HTMLElement>(null);
    const profile=useStudyPreferences(s=>s[mode]);
    const arrival=useReadingSession(s=>mode==='lecture'&&!decorative&&s.session&&!s.session.finishedAt&&s.session.end===page?s.session.endVerse:null);
    const bookmark=useReadingBookmarkStore(s=>s.bookmark);
    const notes=useReaderNotesStore(s=>s.notes);
    const hold=useVersePress(()=>{},page,mode==='memorisation');
    useEffect(()=>{let cancelled=false,remoteReady=false;setBundle(null);setError(false);
        const local=mode==='memorisation'?import('../../Hifdh/localRecallPage').then(async({localRecallPage})=>{
            const data=await localRecallPage(page);
            const opening=data.layout.some(l=>l.type==='basmala')?await localRecallPage(1):null;
            if(!cancelled&&!remoteReady)setBundle({data,font:UNICODE_PAGE_FONT,opening,openingFont:UNICODE_PAGE_FONT,settled:true});
            return true;
        }).catch(()=>false):null;
        void (async()=>{const data=await loadInteractivePage(page);const opening=data.layout.some(l=>l.type==='basmala')?await loadInteractivePage(1):null;
            if(cancelled)return;remoteReady=true;setBundle({data,font:UNICODE_PAGE_FONT,opening,openingFont:UNICODE_PAGE_FONT,settled:false});
            const [font,openingFont]=await Promise.all([loadPageFont(page,paper,pageFontSamples(data.words)).catch(()=>UNICODE_PAGE_FONT),opening?loadPageFont(1,paper,pageFontSamples(opening.words)).catch(()=>UNICODE_PAGE_FONT):Promise.resolve(UNICODE_PAGE_FONT)]);
            if(!cancelled)setBundle({data,font,opening,openingFont,settled:true});
        })().catch(async()=>{if(!(await local)&&!cancelled)setError(true);});return()=>{cancelled=true;};
    },[page,paper,retry,mode]);
    const positions=useMemo(()=>{if(!bundle)return [];const ctx=document.createElement('canvas').getContext('2d');if(!ctx)return [];ctx.direction='rtl';return composePage(bundle.data,(glyph,size)=>{ctx.font=`${size}px ${bundle.font.family}`;return ctx.measureText(glyph).width;},bundle.font.mode==='unicode'?unicodeWord:w=>w.glyph);},[bundle]);
    useLayoutEffect(()=>{
        const element=paperElement.current;
        if (mode!=='memorisation'||!element) return;
        const glyphs=Array.from(element.querySelectorAll<HTMLElement>('.memory-shared-glyph'));
        const fit=()=>{
            const scales=glyphs.map(glyph=>{
                const width=glyph.offsetWidth, cell=glyph.parentElement?.clientWidth;
                return width&&cell?Math.max(0,Math.min(1,(cell-.5)/width)):1;
            });
            glyphs.forEach((glyph,index)=>glyph.style.setProperty('--memory-word-fit',String(scales[index])));
        };
        fit();
        const resize=new ResizeObserver(fit);
        for (const glyph of glyphs) resize.observe(glyph);
        return ()=>resize.disconnect();
    },[mode,positions]);

    const isReflow = mode === 'memorisation' && reflowZoom > 1.01 && !!bundle;
    const useNativeFilters=mode==='memorisation'&&bundle?.font.mode==='colrv1';
    const words=positions.map(item=>{
        const state=wordState?.(item.word);
        const show=state?.colors??showColors;
        const mask=useNativeFilters&&item.word.kind==='word'?qcfTajwidMask(item.word.rules,profile,show):null;
        return {...item,state,show,mask};
    });
    const studyPalettes=bundle&&useNativeFilters
        ? qcfStudyPaletteCss(bundle.font.family,paper,words.flatMap(word=>word.mask===null?[]:[word.mask]))
        : '';

    const verseWords = (word:MushafWord) => mode==='memorisation'
        ? bundle!.data.words.filter(w=>w.verseKey===word.verseKey&&w.kind==='word') : [];

    // Group lines in exact page order into surah headers, basmalas, and continuous RTL flow runs when zoomed
    const reflowSections = useMemo(() => {
        if (!isReflow || !bundle) return [];
        const wordsByLine = new Map<number, typeof words>();
        for (const item of words) {
            const list = wordsByLine.get(item.word.line) ?? [];
            list.push(item);
            wordsByLine.set(item.word.line, list);
        }
        type Section =
            | { kind: 'surah'; key: string; surah: number }
            | { kind: 'basmala'; key: string }
            | { kind: 'flow'; key: string; items: typeof words };
        const out: Section[] = [];
        let currentFlow: typeof words | null = null;
        for (const line of bundle.data.layout) {
            if (line.type === 'surah') {
                currentFlow = null;
                out.push({ kind: 'surah', key: `s-${line.n}`, surah: line.surah || 1 });
            } else if (line.type === 'basmala') {
                currentFlow = null;
                out.push({ kind: 'basmala', key: `b-${line.n}` });
            } else {
                const lineItems = wordsByLine.get(line.n) ?? [];
                if (!lineItems.length) continue;
                if (!currentFlow) {
                    currentFlow = [];
                    out.push({ kind: 'flow', key: `f-${line.n}`, items: currentFlow });
                }
                currentFlow.push(...lineItems);
            }
        }
        return out;
    }, [isReflow, bundle, words]);

    if (isReflow && bundle) {
        const cardWidth = Math.max(260, Math.round(reflowWidth ?? READER_PAPER_WIDTH * scale));
        const baseFontPx = (positions[0]?.fontSize ?? 24) * scale;
        const reflowFontPx = +(Math.max(15, baseFontPx * reflowZoom)).toFixed(2);
        const basmalaFontPx = +(Math.max(18, (page < 3 ? 40 : 30) * scale * Math.min(reflowZoom, 1.75))).toFixed(2);
        const surahName = CHAPTERS[(bundle.data.verses[0]?.surah || 1) - 1].name;
        const juzLabel = `الجزء ${(bundle.data.verses[0]?.juz || 1).toLocaleString('ar-EG')}`;
        return <div className="iq-scaled-page iq-facing-page iq-reflow-page" data-page-ready={bundle.data.page===page&&bundle.settled&&positions.length>0?'true':undefined} data-reflow="true" style={{width:cardWidth}} inert={decorative} aria-hidden={decorative||undefined}>
            <article ref={paperElement} className={`iq-paper iq-paper-reflow ${page<3?'iq-paper-opening':''} memory-leaf`} aria-label={`Mushaf de mémorisation, page ${page}`} style={{width:cardWidth}}>
                <div className="iq-paper-meta iq-reflow-meta">
                    <span>{juzLabel}</span>
                    <span>{surahName}</span>
                </div>
                {studyPalettes&&<style>{studyPalettes}</style>}
                <div className="iq-reflow-body" dir="rtl" lang="ar">
                    {reflowSections.map(sec => {
                        if (sec.kind === 'surah') {
                            return <h1 key={sec.key} className="iq-surah-line iq-reflow-surah" dir="rtl" lang="ar">{CHAPTERS[sec.surah - 1].name}</h1>;
                        }
                        if (sec.kind === 'basmala') {
                            return <div key={sec.key} className="iq-basmala iq-reflow-basmala" role="img" aria-label="Basmala" style={{fontFamily:bundle.openingFont.family,fontSize:basmalaFontPx}}>
                                {bundle.opening?.words.filter(w=>w.verseKey==='1:1'&&w.kind==='word').map(w=>bundle.openingFont.mode==='unicode'?w.text:w.glyph).join(bundle.openingFont.mode==='unicode'?' ':'')}
                            </div>;
                        }
                        return <div key={sec.key} className="iq-reflow-block" dir="rtl" lang="ar" style={{fontSize:reflowFontPx}}>
                            {sec.items.map(({word:w,width,state,show,mask})=>{
                                const verse=bundle.data.verses.find(v=>`${v.surah}:${v.numberInSurah}`===w.verseKey)!;
                                return <Fragment key={w.key}><span {...(onVerse?hold(verse,selection=>onVerse(selection,w,verseWords(w))):{})} role="button" tabIndex={decorative?-1:0}
                                    className={`iq-word iq-word-reflow ${w.kind==='end'?'iq-word-end':''} ${state?.masked?"iq-word-masked":""} ${state?.framed&&profile.frameVerse?"iq-word-verse study-framed":""} ${state?.current&&profile.underlineWord?"iq-word-tracked":""} ${state?.review&&profile.markReview?"study-review":""} ${bundle.font.mode==='unicode'?'iq-word-unicode':''}`}
                                    data-line={w.line} data-word-key={w.key} data-audio-word={state?.playing||undefined} data-reciting-word={state?.reciting&&profile.underlineWord||undefined} data-pronunciation-word={state?.pronunciationFinding||undefined} data-recitation-start={state?.recitationStart||undefined} aria-pressed={state?.recitationStart} data-hizb-start={showHizbMark?.(w)||undefined}
                                    aria-label={state?.masked?`Mot masqué · ${w.position}`:`${w.text} · ${w.verseKey} · ${w.kind==='end'?'Écouter depuis ce verset':`mot ${w.position}`}`}
                                    style={{fontFamily:bundle.font.family,fontPalette:mask?qcfStudyPaletteName(bundle.font.family,paper,mask):bundle.font.mode==='colrv1'?fontPaletteName(bundle.font.family,paper):undefined}}
                                    onClick={e=>{e.stopPropagation();onWord?.(w,verseWords(w));}}
                                    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onWord?.(w,verseWords(w));}else if(onVerse&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){e.preventDefault();const r=e.currentTarget.getBoundingClientRect();onVerse({ayah:verse,x:r.left,y:r.top},w,verseWords(w));}}}>
                                    <span aria-hidden="true" className={w.kind==='word'?'memory-shared-glyph':undefined}>
                                        <StudyGlyph word={w} font={bundle.font} paper={paper} profile={profile} show={show} width={width} size={reflowFontPx} appearance={glyphAppearance} withNativePalette={mask!==null}/>
                                    </span>
                                </span>{' '}</Fragment>;
                            })}
                        </div>;
                    })}
                </div>
                <footer className="iq-reflow-footer">
                    <span className="iq-reflow-juz">{juzLabel}</span>
                    <span className="iq-page-number iq-reflow-page-num">{page.toLocaleString('ar-EG')}</span>
                    <span className="iq-reflow-juz-spacer" aria-hidden="true" />
                </footer>
            </article>
        </div>;
    }

    return <div className="iq-scaled-page iq-facing-page" data-page-ready={bundle?.data.page===page&&bundle.settled&&positions.length>0?'true':undefined} style={{width:READER_PAPER_WIDTH*scale,height:READER_PAPER_HEIGHT*scale}} inert={decorative} aria-hidden={decorative||undefined}>
        {!bundle?<div className="iq-facing-loading" role={decorative?undefined:'status'}>{error?<><span>Page {page} indisponible.</span><button onClick={()=>setRetry(v=>v+1)}>Réessayer</button></>:`Préparation de la page ${page}…`}</div>:<article ref={paperElement} className={`iq-paper ${page<3?'iq-paper-opening':''}${mode==='memorisation'?' memory-leaf':''}`} aria-label={`Mushaf ${mode==='memorisation'?'de mémorisation':'Tajwid interactif'}, page ${page}`} style={{transform:`scale(${scale})`}}>
            {!decorative&&mode==="lecture"&&bookmark?.page===page&&bookmark.view==='tajweed-interactive'&&<BookRibbon marked length={bookmark.ribbonLength} scale={scale} onSave={ribbonLength=>useReadingBookmarkStore.getState().save({...bookmark,ribbonLength})} onRemove={()=>useReadingBookmarkStore.getState().remove()}/>}
            <PageOrnaments opening={page<3}/><div className="iq-paper-meta"><span>الجزء {(bundle.data.verses[0]?.juz||1).toLocaleString('ar-EG')}</span><span>{CHAPTERS[(bundle.data.verses[0]?.surah||1)-1].name}</span></div>
            {bundle.data.layout.filter(l=>l.type==='surah').map(l=><h1 key={l.n} className={page<3?'iq-surah-title':'iq-surah-line'} style={page>=3?{top:lineY(page,l.n)}:undefined} dir="rtl" lang="ar">{CHAPTERS[(l.surah||1)-1].name}</h1>)}
            {bundle.data.layout.filter(l=>l.type==='basmala').map(l=><div key={l.n} className="iq-basmala" role="img" aria-label="Basmala" style={{top:lineY(page,l.n),fontFamily:bundle.openingFont.family,fontSize:page<3?43:32}}>{bundle.opening?.words.filter(w=>w.verseKey==='1:1'&&w.kind==='word').map(w=>bundle.openingFont.mode==='unicode'?w.text:w.glyph).join(bundle.openingFont.mode==='unicode'?' ':'')}</div>)}
            {studyPalettes&&<style>{studyPalettes}</style>}
            <div className="iq-words" dir="rtl" lang="ar">{words.map(({word:w,x,y,width,fontSize,state,show,mask})=>{const verse=bundle.data.verses.find(v=>`${v.surah}:${v.numberInSurah}`===w.verseKey)!;return <span key={w.key} {...(onVerse?hold(verse,selection=>onVerse(selection,w,verseWords(w))):{})} role="button" tabIndex={decorative?-1:0} className={`iq-word ${state?.masked?"iq-word-masked":""} ${state?.framed&&profile.frameVerse?"iq-word-verse study-framed":""} ${state?.current&&profile.underlineWord?"iq-word-tracked":""} ${state?.review&&profile.markReview?"study-review":""} ${arrival===w.verseKey&&w.kind==='end'?'iq-session-end':''} ${bundle.font.mode==='unicode'?'iq-word-unicode':''}`} data-line={w.line} data-word-key={w.key} data-audio-word={state?.playing||undefined} data-reciting-word={state?.reciting&&profile.underlineWord||undefined} data-pronunciation-word={state?.pronunciationFinding||undefined} data-recitation-start={state?.recitationStart||undefined} aria-pressed={state?.recitationStart} data-hizb-start={showHizbMark?.(w)||undefined} aria-label={state?.masked?`Mot masqué · ${w.position}`:`${w.text} · ${w.verseKey} · ${w.kind==='end'?'Écouter depuis ce verset':`mot ${w.position}`}`} style={{left:x,top:y,width,fontSize,fontFamily:bundle.font.family,fontPalette:mask?qcfStudyPaletteName(bundle.font.family,paper,mask):bundle.font.mode==='colrv1'?fontPaletteName(bundle.font.family,paper):undefined}}
                onClick={e=>{e.stopPropagation();onWord?.(w,verseWords(w));}}
                onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onWord?.(w,verseWords(w));}else if(onVerse&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){e.preventDefault();const r=e.currentTarget.getBoundingClientRect();onVerse({ayah:verse,x:r.left,y:r.top},w,verseWords(w));}}}>
                <span aria-hidden="true" className={mode==='memorisation'&&w.kind==='word'?'memory-shared-glyph':undefined}>
                    <StudyGlyph word={w} font={bundle.font} paper={paper} profile={profile} show={show} width={width} size={fontSize} appearance={glyphAppearance} withNativePalette={mask!==null}/>
                </span>
            </span>;})}</div><span className="iq-page-number">{page.toLocaleString('ar-EG')}</span><span className="iq-paper-edition">مصحف التجويد · حفص عن عاصم</span>
        </article>}
        {!decorative&&mode==="lecture"&&bundle&&<div className="iq-margin-notes">{Object.values(notes).filter(n=>n.page===page).map(n=>{const word=bundle.data.words.find(w=>w.verseKey===`${n.surah}:${n.ayah}`);return word?<button key={`${n.surah}:${n.ayah}`} aria-label={`Annotation du verset ${n.surah}:${n.ayah}`} style={{top:lineY(page,word.line)*scale}} onClick={e=>{e.stopPropagation();onNote?.(n);}}><MessageSquare size={15}/></button>:null;})}</div>}
    </div>;
}
