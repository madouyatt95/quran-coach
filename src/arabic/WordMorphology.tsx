import {useEffect,useState} from 'react';
import {wordGrammarSource,VERSE_GRAMMAR} from './data';
import {wordCourses} from './learningConnections';
import type {MushafWord} from '../lib/interactiveMushaf/model';

const tags: Record<string,string> = {
    N:'Nom', PN:'Nom propre', ADJ:'Adjectif', V:'Verbe', T:'Adverbe de temps', LOC:'Adverbe de lieu',
    P:'Préposition', CONJ:'Conjonction', PRON:'Pronom', REL:'Pronom relatif', DEM:'Démonstratif', DET:'Article défini',
    NEG:'Négation', INTG:'Interrogation', VOC:'Vocatif', COND:'Condition', ACC:'Particule accusative',
    EMPH:'Emphase', FUT:'Futur', IMPV:'Impératif', RES:'Restriction', PREV:'Prévention', SUB:'Subordination',
    NOM:'Nominatif',GEN:'Génitif',ACCUSATIVE:'Accusatif',PERF:'Accompli',IMPF:'Inaccompli',IMPV_FORM:'Impératif',
    ACT:'Actif',PASS:'Passif',PCPL:'Participe',VN:'Nom verbal',IND:'Indicatif',JUS:'Jussif',SUBJ:'Subjonctif',
};
const script:Record<string,string> = {
    "'":'ء','|':'آ','>':'أ','&':'ؤ','<':'إ','}':'ئ',A:'ا',b:'ب',p:'ة',t:'ت',v:'ث',j:'ج',H:'ح',x:'خ',
    d:'د','*':'ذ',r:'ر',z:'ز',s:'س','$':'ش',S:'ص',D:'ض',T:'ط',Z:'ظ',E:'ع',g:'غ',f:'ف',q:'ق',k:'ك',
    l:'ل',m:'م',n:'ن',h:'ه',w:'و',Y:'ى',y:'ي',F:'ً',N:'ٌ',K:'ٍ',a:'َ',u:'ُ',i:'ِ','~':'ّ',o:'ْ','`':'ٰ','{':'ٱ',
};
const convert=(s:string)=>[...s].map(c=>script[c]??'').join('');
const letters=(s:string)=>s.normalize('NFD').replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g,'').replace(/ٱ/g,'ا').replace(/ى/g,'ي');
let source: Promise<Map<string,string[]>> | undefined;
function loadCorpus() {
    return source ??= fetch('/data/quranic-corpus-morphology-0.4.txt').then(async response=>{
        if(!response.ok) throw Error();
        const lines=await response.text();
        if(!lines.includes('LOCATION\tFORM\tTAG\tFEATURES')) throw Error();
        const verses=new Map<string,string[]>();
        for(const row of lines.split(/\r?\n/)){
            const key=/^\((\d+:\d+):/.exec(row)?.[1];
            if(key){const rows=verses.get(key); if(rows)rows.push(row);else verses.set(key,[row]);}
        }
        return verses;
    }).catch(error=>{source=undefined;throw error;});
}
export function WordMorphology({word}:{word:MushafWord}) {
    const [opened,open]=useState(false),[lines,setLines]=useState<string[]|null>(null),[failed,fail]=useState(false),[attempt,retry]=useState(0);
    useEffect(()=>{
        if(!opened)return;
        let active=true;fail(false);setLines(null);
        void loadCorpus().then(corpus=>{
            const rows=(corpus.get(word.verseKey)||[]).filter(row=>row.startsWith('('+word.verseKey+':'+word.position+':'));
            const spelling=rows.map(row=>convert(row.split('\t')[1])).join('');
            if(active)setLines(letters(spelling)===letters(word.text)?rows:[]);
        }).catch(()=>{if(active)fail(true);});
        return ()=>{active=false;};
    },[opened,word.verseKey,word.position,word.text,attempt]);
    const note=wordCourses(word).length && VERSE_GRAMMAR[word.verseKey]?.words.find(w=>w.position===word.position);
    return <details onToggle={e=>open(e.currentTarget.open)}><summary>Grammaire et morphologie</summary>
        {opened&&<>{note ? <p>{note.detail}</p>:null}
        {failed?<button onClick={()=>retry(n=>n+1)}>Recharger l’analyse</button>:lines===null?<p role="status">Chargement…</p>:!lines.length?<p>Correspondance avec cette graphie à vérifier.</p>:lines.map(row=>{
            const [loc,form,tag,features]=row.split('\t');
            const fields=features.split('|'),root=fields.find(x=>x.startsWith('ROOT:'))?.slice(5);
            const grammar=fields.filter(f=>!f.includes(':')&&f!=='STEM'&&f!=='PREFIX'&&f!=='SUFFIX'&&(tags[f]||/^\([IVX]+\)$/.test(f))).map(f=>f==='ACC'?'Accusatif':tags[f]||'Forme '+f);
            return <p key={loc}><b dir="rtl" lang="ar">{convert(form)}</b> · {tags[tag]||'Particule ('+tag+')'}{grammar.length?' · '+grammar.join(' · '):''}{root&&<> · Racine <b dir="rtl" lang="ar">{convert(root)}</b></>}</p>;
        })}<a href={wordGrammarSource(word.verseKey,word.position)} target="_blank" rel="noreferrer">Quranic Arabic Corpus · analyse du mot</a> · <a href="https://tanzil.net" target="_blank" rel="noreferrer">Texte Tanzil</a></>}
    </details>;
}
