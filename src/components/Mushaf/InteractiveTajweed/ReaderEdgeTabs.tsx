import {Capacitor} from '@capacitor/core';
import {useEffect,useRef} from 'react';
import {Bookmark,MessageSquare,Layers} from 'lucide-react';
import {useReadingBookmarkStore,type ReadingBookmark} from '../../../stores/readingBookmarkStore';
import {useReaderNotesStore} from '../../../stores/readerNotesStore';
import './ReaderEdgeTabs.css';
export function ReaderEdgeTabs({page,onBookmark,onNotes,onPages,onHold,onRelease,heldPage}:{page:number;onBookmark:(bookmark:ReadingBookmark)=>void;onNotes:()=>void;onPages:()=>void;onHold:()=>void;onRelease:()=>void;heldPage:number|null}){
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const held=useRef(false);
 const pointer=useRef<number|null>(null);
 const clear=()=>{if(timer.current!==null)clearTimeout(timer.current);timer.current=null;};
 useEffect(()=>clear,[]);
 const release=(id:number)=>{if(pointer.current!==id)return;pointer.current=null;clear();if(held.current)onRelease();};
 const saved=useReadingBookmarkStore(s=>s.bookmarks),notes=useReaderNotesStore(s=>s.notes);
 const bookmarks=saved.filter(b=>b.view==='tajweed-interactive').slice(0,2);
 return <nav className="iq-edge-tabs" aria-label="Repères en marge" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
 <button style={{touchAction:'none'}} title="Maintenez pour garder votre page pendant le feuilletage" aria-label={`Feuilleter depuis la page ${page}. Maintenir pour garder sa place.`} aria-pressed={heldPage!==null}
 onPointerDown={e=>{if(e.button!==0||pointer.current!==null)return;pointer.current=e.pointerId;held.current=false;e.currentTarget.setPointerCapture(e.pointerId);timer.current=setTimeout(()=>{held.current=true;onHold();
 if(Capacitor.isNativePlatform())void import('@capacitor/haptics').then(({Haptics,ImpactStyle})=>Haptics.impact({style:ImpactStyle.Light})).catch(()=>{});
 else navigator.vibrate?.(15);},350);}}
 onPointerUp={e=>release(e.pointerId)} onPointerCancel={e=>release(e.pointerId)} onLostPointerCapture={e=>release(e.pointerId)}
 onContextMenu={e=>e.preventDefault()} onClick={e=>{if(!held.current||e.detail===0)onPages();held.current=false;}}><Layers size={14}/><small>{heldPage??page}</small></button>{bookmarks.map(b=><button key={b.id||b.page} aria-label={`${b.label||'Signet'} · page ${b.page}`} aria-current={b.page===page?'page':undefined} onClick={()=>onBookmark(b)}><Bookmark size={14}/><small>{b.page}</small></button>)}{Object.keys(notes).length>0&&<button aria-label="Mes annotations du Mushaf" onClick={onNotes}><MessageSquare size={15}/></button>}
 </nav>;
}
