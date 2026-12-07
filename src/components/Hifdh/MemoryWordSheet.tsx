import {useEffect,useRef,useState} from 'react';
import {Bookmark,Pause,Play,Repeat,Share2,Volume2} from 'lucide-react';
import {MemorySheet} from './MemorySheet';
import {memoryPaperTheme,useMemoryEdition} from './memoryEdition';
import {CHAPTERS,pageForVerse,type MushafWord} from '../../lib/interactiveMushaf/model';
import {getAudioUrl} from '../../lib/quranApi';
import {WordMorphology} from '../../arabic/WordMorphology';
import {VerseTafsir} from '../Mushaf/InteractiveTajweed/VerseTafsir';
import {useStudyPreferences} from '../Mushaf/InteractiveTajweed/studyPreferences';
import {RULES} from '../../lib/interactiveMushaf/ruleLabels';
import {useReaderNotesStore} from '../../stores/readerNotesStore';
import {useReadingBookmarkStore} from '../../stores/readingBookmarkStore';
import {fallbackRuleColor} from '../Mushaf/InteractiveTajweed/glyphStyle';
import {TranslationRibbon} from '../Mushaf/InteractiveTajweed/TranslationRibbon';

export function MemoryWordSheet({verse,initial,close,start,onListenWords}:{
    verse:MushafWord[];initial:number;close:()=>void;start:(s:number,a:number)=>void;
    onListenWords:(s:number,a:number,first:number,last:number,count:number)=>void;
}){
    const [idx,choose]=useState(Math.max(0,verse.findIndex(w=>w.position===initial))),word=verse[idx];
    const [s,a]=word.verseKey.split(':').map(Number),page=pageForVerse(s,a)!;
    const [rangeStart, chooseStart] = useState<number | null>(null);
    const rangeEnd = rangeStart === null ? null : Math.max(rangeStart, word.position);
    const rangeFirst = rangeStart === null ? null : Math.min(rangeStart, word.position);
    const selecting=rangeFirst!==null && rangeEnd!==null;
    const note=useReaderNotesStore(store=>store.notes[word.verseKey]);
    const [text,edit]=useState(note?.text||''),[msg,notify]=useState(''),[translation,setTranslation]=useState(false);
    const [tab,setTab]=useState<'word'|'tafsir'|'note'>('word');
    const strip=useRef<HTMLDivElement>(null),audio=useRef<HTMLAudioElement>(null);
    const [playing,setPlaying]=useState(''),reciter=useMemoryEdition(store=>store.options.reciter);
    const paper=useMemoryEdition(store=>memoryPaperTheme(store.options.paper));
    const markLabel='Mémorisation · '+word.verseKey;
    const bookmark=useReadingBookmarkStore(store=>store.bookmarks.find(b=>b.label===markLabel&&b.surah===s&&b.ayah===a));
    const change=useStudyPreferences(store=>store.change);
    useEffect(()=>{
        const row=strip.current, selected=row?.querySelector('[aria-pressed=true]');
        if (!row || !selected) return;
        const bounds=row.getBoundingClientRect(), target=selected.getBoundingClientRect();
        if (target.left<bounds.left||target.right>bounds.right) row.scrollLeft+=(target.left+target.right-bounds.left-bounds.right)/2;
    },[idx,tab,selecting]);
    function play(src:string|null,key:string){
        const el=audio.current;if(!el||!src)return;
        el.pause();if(playing===key){setPlaying('');return;}
        window.dispatchEvent(new Event('quran-stop-playback'));el.src=src;setPlaying(key);
        void el.play().catch(()=>{setPlaying('');notify('Audio indisponible. Réessayez.');});
    }
    function select(i:number){audio.current?.pause();setPlaying('');choose(i);}
    function mark(){
        const store=useReadingBookmarkStore.getState();
        if(bookmark)store.remove(bookmark.id);
        else store.saveNamed({surah:s,ayah:a,page,view:'tajweed-interactive',precision:'verse'},markLabel);
    }
    async function share(){
        const text=verse.map(w=>w.text).join(' ')+'\n'+CHAPTERS[s-1].latin+' · '+s+':'+a;
        try{if(navigator.share)await navigator.share({text});else{await navigator.clipboard.writeText(text);notify('Verset copié.');}}
        catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))notify('Partage indisponible.');}
    }
    const wordStrip=<div key="words" ref={strip} className="memory-verse-strip" dir="rtl" lang="ar" role="group" aria-label="Mots du verset">
        {verse.map((w,i)=><button type="button" key={w.key} aria-pressed={i===idx}
            data-in-range={selecting&&w.position>=rangeFirst&&w.position<=rangeEnd||undefined} onClick={()=>select(i)}>{w.text}</button>)}
    </div>;
    return <MemorySheet title={CHAPTERS[s-1].latin+' · '+a} onClose={close} actions={<>
        {!selecting&&<>
            <div className="memory-sheet-actions"><button onClick={()=>play(getAudioUrl(reciter,CHAPTERS[s-1].offset+a),'verse')}>{playing==='verse'?<Pause/>:<Play/>} Verset</button><button aria-pressed={!!bookmark} onClick={mark}><Bookmark/> {bookmark?'Retirer le signet':'Marquer'}</button><button onClick={()=>void share()}><Share2/> Partager</button></div>
            <div className="memory-tabs">{([['word','Mot'],['tafsir','Tafsir'],['note','Ma note']] as const).map(([id,label])=><button key={id} aria-pressed={id===tab} onClick={()=>setTab(id)}>{label}</button>)}</div>
        </>}
        {tab==='word'&&wordStrip}
        {selecting&&<div className="memory-sheet-actions">
            <button type="button" onClick={()=>chooseStart(null)}>Annuler</button>
            <button type="button" onClick={()=>{audio.current?.pause();close();onListenWords(s,a,rangeFirst,rangeEnd,verse.length);}}>
                <Repeat/> {rangeFirst===rangeEnd?'Boucle mot '+rangeFirst:'Boucle mots '+rangeFirst+' → '+rangeEnd}
            </button>
        </div>}
    </>}>
        <audio ref={audio} onEnded={()=>setPlaying('')} onError={()=>{setPlaying('');notify('Audio indisponible.');}}/>
        {selecting&&<p role="status">Mot {rangeStart} sélectionné comme début. Touche le mot de fin dans la barre ci-dessus pour lancer la boucle mot-à-mot (vitesse 0,5×–1,5×, répétitions, Écoute → Répète).</p>}
        {tab==='word'&&!selecting&&<><div className="memory-word-detail"><button aria-label="Écouter la prononciation du mot" disabled={!word.audio} onClick={()=>play(word.audio,'word')}>{playing==='word'?<Pause/>:<Volume2/>}</button><div><b lang="ar" dir="rtl">{word.tajweedSegments.map((seg,i)=><span key={i} style={{color:fallbackRuleColor(seg.rule,paper)}}>{seg.text}</span>)}</b><small>{word.transliteration}</small></div><p>{word.french||'Sens non renseigné pour ce mot.'}</p></div>
        {word.rules.filter(r=>RULES[r]).map(r=><div className="memory-rule-row" key={r}><b>{RULES[r]}</b><button onClick={()=>{change('memorisation',{colors:true,onlyRule:r});close();}}>Travailler uniquement cette règle</button></div>)}
        <button type="button" onClick={()=>{audio.current?.pause();setPlaying('');chooseStart(word.position);}}>Boucle mot-à-mot (0,5×–1,5× · répétitions)</button>
        <WordMorphology key={word.key} word={word}/>
        </>}
        {tab==='tafsir'&&<><VerseTafsir surah={s} ayah={a} initiallyOpen/><button onClick={()=>setTranslation(!translation)}>Traduction française du verset</button>{translation&&<TranslationRibbon surah={s} ayah={a} expanded onExpanded={setTranslation}/>}</>}
        {tab==='note'&&<><label>Ma note sur ce verset<textarea maxLength={2000} value={text} onChange={e=>edit(e.target.value)}/></label>
        <button onClick={()=>{const notes=useReaderNotesStore.getState();if(text.trim())notes.save({surah:s,ayah:a,page,kind:note?.kind||'personal',text});else notes.remove(word.verseKey);notify('Note enregistrée.');}}>Enregistrer la note</button></>}
        {!selecting&&<button className="memory-cta" onClick={()=>{close();start(s,a);}}>Mémoriser à partir de ce verset</button>}
        {msg&&<p role="status">{msg}</p>}
    </MemorySheet>;
}
