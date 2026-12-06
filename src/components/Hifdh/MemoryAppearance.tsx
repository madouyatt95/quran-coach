import {useMemoryEdition,papers,inks,borders,seals,type Appearance} from './memoryEdition';
import {useStudyPreferences} from '../Mushaf/InteractiveTajweed/studyPreferences';

export function MemoryAppearance({ openTajwid }: { openTajwid: () => void }){
    const {options,change}=useMemoryEdition();
    const [colors,setColors]=[useStudyPreferences(s=>s.memorisation.colors),useStudyPreferences(s=>s.change)];
    function choices<K extends keyof Appearance>(name:K,title:string,values:Record<string,string>){
        return <fieldset><legend>{title}</legend><div className="memory-choice-grid">{Object.entries(values).map(([id,label])=><button type="button" key={id} aria-pressed={options[name]===id} onClick={()=>change({[name]:id})}>
            <span className={'memory-sample sample-'+name+' sample-'+id} aria-hidden="true">{name==='seal'?'٥':name==='band'?'سورة':name==='frame'?'۞':'أ'}</span>{label}</button>)}</div></fieldset>;
    }
    return <div className="memory-appearance">
        <div className="memory-tajwid-card">
            <label><input type="checkbox" checked={colors} onChange={e=>setColors('memorisation',{colors:e.target.checked})}/> Couleurs du tajwid</label>
            <button type="button" className="memory-rules-entry" onClick={openTajwid}>Réglages du tajwid</button>
        </div>
        {choices('paper','Papier',papers)}
        {([['hizb','Afficher les repères de division'],['curve','Courbure du papier']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={options[key]} onChange={e=>change({[key]:e.target.checked})}/> {label}</label>)}
        {choices('seal','Marque de fin de verset',seals)}
        {choices('band','Bandeau de sourate',{illuminated:'Enluminé',line:'Filet',plain:'Simple'})}
        {choices('ink','Couleur des ornements',inks)}
        {choices('frame','Cadre de page',borders)}
    </div>;
}
