import {create} from 'zustand';
import {persist} from '../../lib/profilePersist';
import {profileStorage} from '../../lib/profileStorage';
import type { TajwidCoachOptions } from './pronunciationTiming';

export const papers={ivory:'Ivoire', white:'Blanc', night:'Nuit'} as const;
export const inks={gold:'Or ancien',blue:'Azur',green:'Émeraude',plum:'Prune'} as const;
export const borders={none:'Sans cadre',line:'Filet',double:'Double filet',corners:'Coins ornés'} as const;
export const seals={rosette:'Rosace',circle:'Cercle',diamond:'Losange',plain:'Simple'} as const;
export const levels={off:'Désactivé',easy:'Souple',normal:'Normal',strict:'Strict'} as const;
export type MemoryLevel=keyof typeof levels;
export type Appearance={
    paper:keyof typeof papers; ink:keyof typeof inks; frame:keyof typeof borders; seal:keyof typeof seals;
    band:'illuminated'|'line'|'plain'; curve:boolean; hizb:boolean;
    level:MemoryLevel; reciter:string;
    coachTajwid?: TajwidCoachOptions;
    coachPortrait?: boolean;
};
const defaults:Appearance={paper:'ivory',ink:'gold',frame:'none',seal:'rosette',band:'illuminated',curve:true,hizb:true,level:'normal',reciter:'ar.alafasy'};
export function memoryPaperTheme(paper: Appearance['paper']) {
    return paper === 'night' ? 'dark' : paper === 'white' ? 'light' : 'sepia';
}
export const useMemoryEdition=create<{options:Appearance;change:(patch:Partial<Appearance>)=>void;remember:boolean;setRemember:(value:boolean)=>void;focusDeadline:number;setFocusDeadline:(value:number)=>void}>()(persist(set=>({
    options:defaults,remember:true,focusDeadline:0,setFocusDeadline:focusDeadline=>set({focusDeadline}),change:patch=>set(s=>({options:{...s.options,...patch}})),setRemember:remember=>set({remember}),
}),{name:'qc-memory-edition-v1',partialize:s=>({options:s.remember?s.options:defaults,remember:s.remember})}));
const lastPassageKey='qc-memory-book-place-v1';
export function readMemoryPlace(){
    try{const p=JSON.parse(profileStorage.getItem(lastPassageKey)||'null');
        if(p&&Number.isInteger(p.surah)&&p.surah>=1&&p.surah<=114&&Number.isInteger(p.ayah)&&p.ayah>=1&&Number.isInteger(p.end)&&p.end>=p.ayah)return p as {surah:number;ayah:number;end:number};
    }catch{/* Storage is optional for reading. */}
    return null;
}
export function keepMemoryPlace(surah:number,ayah:number,end:number){
    try{profileStorage.setItem(lastPassageKey,JSON.stringify({surah,ayah,end}));}catch{/* Keep the current in-memory session. */}
}
