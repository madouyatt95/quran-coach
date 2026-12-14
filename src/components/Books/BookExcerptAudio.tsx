import {useEffect,useRef,useState} from 'react';
import {useLibraryPlayer} from '../../stores/libraryPlayerStore';
import type {LibraryAudio} from '../../lib/audioProduction';

export function BookExcerptAudio({item,start,end}:{item:LibraryAudio;start:number;end:number}){
    const audio=useRef<HTMLAudioElement>(null),resume=useRef<{id:string;seconds:number}|null>(null);
    const [playing,setPlaying]=useState(false),[error,setError]=useState(false);
    function finish(restore:boolean){
        audio.current?.pause();setPlaying(false);
        const saved=resume.current;resume.current=null;
        const origin=useLibraryPlayer.getState();
        if(restore&&saved&&origin.item?.id===saved.id&&!origin.playing)void origin.play(origin.item,{queue:origin.queue,startAt:saved.seconds,continueSeries:true});
    }
    useEffect(()=>{
        const el=audio.current,details=el?.closest('details');
        const close=()=>{if(!details?.open)finish(true);};
        const silence=()=>finish(false);
        details?.addEventListener('toggle',close);
        window.addEventListener('quran-stop-playback',silence);
        return ()=>{details?.removeEventListener('toggle',close);window.removeEventListener('quran-stop-playback',silence);el?.pause();resume.current=null;};
    },[]);
    async function listen(){
        const el=audio.current;if(!el)return;
        const origin=useLibraryPlayer.getState(),saved=origin.playing&&origin.item?{id:origin.item.id,seconds:origin.position}:null;
        window.dispatchEvent(new Event('quran-stop-playback'));resume.current=saved;
        el.currentTime=start;setError(false);setPlaying(true);
        try{await el.play();}catch{finish(true);setError(true);}
    }
    return <><button onClick={()=>playing?finish(true):void listen()}>{playing?'Terminer l’extrait':'Écouter cet extrait ici'}</button>
    <audio ref={audio} preload="none" src={item.url} onTimeUpdate={()=>{if(audio.current&&audio.current.currentTime>=end)finish(true);}} onEnded={()=>finish(true)}/>
    {error&&<small role="alert">Extrait audio indisponible.</small>}</>;
}
