import {useState} from 'react';
import {AVAILABLE_TAFSIRS} from '../../../lib/tafsirApi';
import {TafsirCommentary} from '../../TafsirCommentary';

export function VerseTafsir({surah,ayah,initiallyOpen=false}:{surah:number;ayah:number;initiallyOpen?:boolean}) {
    const [opened,setOpened]=useState(initiallyOpen);
    const [id,setId]=useState('french_mokhtasar');
    const edition=AVAILABLE_TAFSIRS.find(item=>String(item.id)===id)!;
    return <section className="iq-desk-tafsir">
        <button aria-expanded={opened} onClick={()=>setOpened(!opened)}>{opened?'Replier le commentaire':'Expliquer ce verset'}</button>
        {opened && <><label>Édition du tafsir <select value={id} onChange={e=>setId(e.target.value)}>
            {AVAILABLE_TAFSIRS.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label><TafsirCommentary key={id+':'+surah+':'+ayah} edition={edition} surah={surah} ayah={ayah} onEdition={setId}/></>}
    </section>;
}
