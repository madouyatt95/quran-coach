import {useState} from 'react';
import {useRecallListener} from './useRecallListener';
import {applyEvidence,emptyEvidence} from './recallEvidence';

export function RecallRepair({surah,ayah,position,verses,onModel,onMyVoice,onClose,beforeStart,observation}:{
    surah:number;ayah:number;position:number;verses:string[][];onModel:()=>void;onMyVoice?:()=>void;
    onClose:()=>void;beforeStart:()=>void;observation?:string;
}){
    const [result,setResult]=useState(emptyEvidence);
    const [checked,setChecked]=useState(false);
    const listener=useRecallListener(event=>setResult(prev=>applyEvidence(prev,event,surah,ayah,ayah,verses)));
    const busy=listener.status!=='idle';
    const key=ayah+':'+position;
    const issue=Object.values(result.issues).find(v=>v.key===key);
    return <section className="recall-repair"><h3>Mot attendu · {surah}:{ayah}</h3>
        {observation&&<p>{observation} · à vérifier</p>}
        <p dir="rtl" lang="ar">{verses[ayah-1]?.slice(Math.max(0,position-2),position+1).map((w,i)=>
            <span key={i}>{i+Math.max(1,position-1)===position?<strong>{w}</strong>:w} </span>)}</p>
        <button disabled={busy} onClick={onModel}>Écouter le modèle</button>
        {onMyVoice&&<button disabled={busy} onClick={onMyVoice}>Réécouter ma voix</button>}
        {busy?<button disabled={listener.status==='finishing'} onClick={async()=>{await listener.finish();setChecked(true);}}>Terminer l’essai</button>
        :<button onClick={()=>{beforeStart();setChecked(false);setResult(emptyEvidence());void listener.start(surah,ayah,ayah);}}>Réessayer ce verset</button>}
        {(listener.error||busy)&&<p role="status">{listener.error||listener.message}</p>}
        {checked&&<p role="status">{issue?issue.label+' à vérifier':result.heard.has(key)?'Mot retrouvé dans le verset.':'Mot non confirmé pendant cet essai.'}</p>}
        <button onClick={()=>{listener.cancel();onClose();}}>Continuer le bilan</button>
    </section>;
}
