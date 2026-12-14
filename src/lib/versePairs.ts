import type { Passage } from './learning';
export interface Pair {
    id: string;
    refs: [
        Passage,
        Passage
    ];
    label: string;
}
export const defaults: Pair[] = [{ id: '23:1-87:14', refs: [{ surah: 23, ayah: 1 }, { surah: 87, ayah: 14 }], label: 'Deux ouvertures : « A réussi… »' }, { id: '2:136-3:84', refs: [{ surah: 2, ayah: 136 }, { surah: 3, ayah: 84 }], label: 'La profession de foi' }, { id: '2:58-7:161', refs: [{ surah: 2, ayah: 58 }, { surah: 7, ayah: 161 }], label: 'Deux invitations semblables' }];
export function pairForVerse(surah:number, ayah:number) {
    return defaults.find(pair => pair.refs.some(ref => ref.surah===surah && ref.ayah===ayah));
}
