import {useEffect,useRef,useState} from 'react';
import {createStore,get,setMany,delMany,keys,getMany} from 'idb-keyval';
import {profileKey} from '../../lib/profileStorage';
import chapters from '../../lib/interactiveMushaf/chapters.json';

interface TakeInfo {id:string; surah:number; from:number; to:number; date:number}
let db: ReturnType<typeof createStore>;
const database=()=>db??=createStore(profileKey('qc-private-recitations'),'takes');
export async function saveRecitation(blob:Blob,surah:number,from:number,to:number,id=crypto.randomUUID()){
    if(!blob.size)throw Error('Enregistrement vide');
    const info:TakeInfo={id,surah,from,to,date:Date.now()};
    await setMany([['info:'+id,info],['audio:'+id,blob]],database());
}
export function RecitationLibrary({surah,from,to,onBeforeRecord,allowRecording=true}:{
    surah:number;from:number;to:number;onBeforeRecord:()=>void;allowRecording?:boolean;
}){
    const [list,setList]=useState<TakeInfo[]>([]),[revision,refresh]=useState(0);
    const [stage,setStage]=useState<'idle'|'opening'|'recording'|'saving'>('idle'),[message,setMessage]=useState('');
    const [draft,setDraft]=useState<Blob|null>(null),[filter,setFilter]=useState(false);
    const [choice,choose]=useState<string[]>([]),[remove,setRemove]=useState('');
    const handle=useRef<MediaRecorder|null>(null),generation=useRef(0),limit=useRef<ReturnType<typeof setTimeout>|null>(null);
    const draftId=useRef(crypto.randomUUID()),busy=useRef(false);
    function stop(){if(handle.current?.state==='recording')handle.current.stop();}
    useEffect(()=>{
        const hide=()=>{if(document.hidden)stop();};document.addEventListener('visibilitychange',hide);
        return ()=>{++generation.current;document.removeEventListener('visibilitychange',hide);if(limit.current)clearTimeout(limit.current);stop();handle.current?.stream.getTracks().forEach(t=>t.stop());};
    },[]);
    useEffect(()=>{let active=true;
        void keys(database()).then(k=>getMany<TakeInfo>(k.filter(id=>String(id).startsWith('info:')),database())).then(items=>{
            if(active)setList(items.filter(Boolean).sort((a,b)=>b.date-a.date));
        }).catch(()=>{if(active)setMessage('Bibliothèque locale inaccessible.');});
        return ()=>{active=false;};
    },[revision]);
    async function record(){
        if(busy.current||handle.current||draft)return;
        busy.current=true;const run=++generation.current;
        let stream:MediaStream|undefined;
        try{
            onBeforeRecord();setStage('opening');setMessage('');
            stream=await navigator.mediaDevices.getUserMedia({audio:true});
            if(run!==generation.current||document.hidden){stream.getTracks().forEach(t=>t.stop());return;}
            const recorder=new MediaRecorder(stream);handle.current=recorder;const chunks:Blob[]=[];
            recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
            recorder.onstop=()=>{
                if(limit.current)clearTimeout(limit.current);
                recorder.stream.getTracks().forEach(t=>t.stop());handle.current=null;
                if(run!==generation.current)return;
                setStage('idle');if(chunks.length){draftId.current=crypto.randomUUID();setDraft(new Blob(chunks,{type:recorder.mimeType||chunks[0].type}));}
                else setMessage('Aucun son enregistré.');
            };
            recorder.onerror=()=>{if(run===generation.current)setMessage('Prise interrompue.');stop();};
            recorder.start(1000);setStage('recording');limit.current=setTimeout(stop,20*60*1000);
        }catch{stream?.getTracks().forEach(t=>t.stop());handle.current=null;if(run===generation.current){setMessage('Micro indisponible. Vérifiez son autorisation.');setStage('idle');}}
        finally{busy.current=false;if(run===generation.current&&!handle.current)setStage('idle');}
    }
    const visible=list.filter(r=>!filter||r.surah===surah&&r.from<=to&&r.to>=from);
    return <section className="recitation-library">
        {allowRecording&&<><small>Passage {surah}:{from}–{to} · micro local, 20 min maximum</small>
        {draft?<><TakePlayer blob={draft}/><button disabled={stage==='saving'} onClick={async()=>{setStage('saving');try{await saveRecitation(draft,surah,from,to,draftId.current);setDraft(null);refresh(n=>n+1);setMessage('Prise conservée sur cet appareil.');}catch{setMessage('Sauvegarde impossible. Libérez de l’espace et réessayez.');}finally{setStage('idle');}}}>Garder cette prise</button><button disabled={stage==='saving'} onClick={()=>setDraft(null)}>Écarter la prise</button></>:<button disabled={stage==='opening'} onClick={stage==='recording'?stop:record}>{stage==='recording'?'Terminer la prise':stage==='opening'?'Ouverture du micro…':'Enregistrer ma récitation'}</button>}</>}
        <label><input type="checkbox" checked={filter} onChange={e=>setFilter(e.target.checked)}/> Ce passage uniquement</label>
        {!visible.length&&<p>Aucune prise conservée {filter?'pour ce passage':'sur cet appareil'}.</p>}
        {visible.map(r=><article key={r.id}><strong>{chapters[r.surah-1]?.latin} · {r.from}–{r.to}</strong><small>{new Date(r.date).toLocaleString('fr-FR')}</small>
            <button aria-pressed={choice.includes(r.id)} onClick={()=>choose(ids=>ids.includes(r.id)?ids.filter(i=>i!==r.id):[...ids.slice(-1),r.id])}>{choice.includes(r.id)?'Fermer le lecteur':'Réécouter / comparer'}</button>
            {choice.includes(r.id)&&<StoredPlayer id={r.id}/>}
            <button onClick={()=>setRemove(r.id)}>Supprimer</button>{remove===r.id&&<><button onClick={async()=>{try{await delMany(['audio:'+r.id,'info:'+r.id],database());setRemove('');refresh(n=>n+1);}catch{setMessage('Suppression impossible.');}}}>Confirmer la suppression</button><button onClick={()=>setRemove('')}>Annuler</button></>}
        </article>)}
        {message&&<p role="status">{message}</p>}
    </section>;
}
function StoredPlayer({id}:{id:string}){
    const [blob,setBlob]=useState<Blob>(),[error,fail]=useState(false);
    useEffect(()=>{let active=true;void get<Blob>('audio:'+id,database()).then(b=>{if(active){setBlob(b);fail(!b);}}).catch(()=>{if(active)fail(true);});return()=>{active=false;};},[id]);
    return blob?<TakePlayer blob={blob}/>:<p role="status">{error?'Prise inaccessible.':'Ouverture…'}</p>;
}
function TakePlayer({blob}:{blob:Blob}){
    const [url,setUrl]=useState('');
    useEffect(()=>{const u=URL.createObjectURL(blob);setUrl(u);return()=>URL.revokeObjectURL(u);},[blob]);
    return url?<audio controls src={url} onPlay={e=>{for(const a of document.querySelectorAll<HTMLAudioElement>('.recitation-library audio'))if(a!==e.currentTarget)a.pause();}}/>:null;
}
