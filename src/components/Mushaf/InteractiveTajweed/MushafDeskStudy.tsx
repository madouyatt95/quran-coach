import {SaveExcerpt,StudyNotebook} from '../../Notebook/StudyNotebook';
import {useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {Pin,PinOff} from 'lucide-react';
import {VerseTafsir} from './VerseTafsir';
import type {Ayah} from '../../../types';
import type {MushafWord} from '../../../lib/interactiveMushaf/model';
import type {PageFont,PaperTheme} from '../../../lib/interactiveMushaf/service';
export interface DeskStudySnapshot {verse:Ayah;translation:string;word:MushafWord|null;font:PageFont;paper:PaperTheme;page:number}
export function MushafDeskStudy({snapshot,renderWord,onListen}:{snapshot:DeskStudySnapshot|null;renderWord:(snapshot:DeskStudySnapshot,locked:boolean,onClose:()=>void)=>ReactNode;onListen:(verse:Ayah)=>void}){
 const [pinned,setPinned]=useState<DeskStudySnapshot|null>(null);
 const [dismissedWord,setDismissedWord]=useState('');
 const shown=pinned||snapshot,key=shown?`${shown.verse.surah}:${shown.verse.numberInSurah}`:'';
 if(!shown)return <p>Ouvrez la fiche d’un mot par un appui long pour étudier son sens et sa prononciation.</p>;
 return <section className="iq-desk-study" aria-label="Étude du passage"><header><div><small>{pinned?'EXPLICATION ÉPINGLÉE':'VOTRE SÉLECTION'}</small><h3>Verset {key} · p. {shown.page}</h3></div><button aria-label={pinned?'Suivre la sélection':'Épingler cette explication'} aria-pressed={!!pinned} onClick={()=>{setPinned(pinned?null:shown);setDismissedWord('');}}>{pinned?<PinOff size={18}/>:<Pin size={18}/>}</button></header>
  {!pinned&&<p className="iq-desk-pin-note">Faites un appui long sur un mot pour afficher son sens ici.</p>}
  {pinned&&<p className="iq-desk-pin-note">Cette explication reste affichée pendant votre lecture.<button onClick={()=>setPinned(null)}>Suivre la sélection</button></p>}
  {shown.word&&(!pinned||dismissedWord!==shown.word.key)&&renderWord(shown,!!pinned,()=>setDismissedWord(shown.word!.key))}
  <section className="iq-desk-verse"><p className="iq-verse-arabic" lang="ar" dir="rtl">{shown.verse.text}</p><p>{shown.translation||'La traduction de ce passage n’est pas encore disponible.'}</p><small>Traduction · Muhammad Hamidullah</small></section>
  <div className="pupitre-study-actions"><button onClick={()=>onListen(shown.verse)}>Écouter le verset</button><Link to={`/tafsir?surah=${shown.verse.surah}&ayah=${shown.verse.numberInSurah}`} state={{readerReturn:{to:`/read?page=${shown.page}`,label:'Retour au Mushaf'}}}>Ouvrir le Tafsir</Link></div>
 <VerseTafsir surah={shown.verse.surah} ayah={shown.verse.numberInSurah}/>
 <details><summary>Mon carnet du passage</summary>{shown.translation&&<SaveExcerpt entry={{id:`quran:${key}`,title:`Coran ${key}`,text:shown.translation,reference:`Coran ${key} · Traduction Muhammad Hamidullah`,href:`/read?page=${shown.page}&surah=${shown.verse.surah}&ayah=${shown.verse.numberInSurah}`}}/>}<StudyNotebook compact/></details>
 </section>;
}
