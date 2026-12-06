import {describe, expect, it} from 'vitest';
import {citedHadiths, citedVerses, referenceKey} from './tafsirReferences';

describe('les citations présentes dans le commentaire', () => {
    it('reconnaît les références nommées, les chiffres arabes, les plages et les listes sans les confondre', () => {
        const sample = 'Coran 2:255–256 ; (Coran 2:255–256) ; [Al-Baqarah: 4, 6-7] ; [البَقَرة: ٤، ٦-٧] ; [Yusuf 12:3]';
        expect(citedVerses(sample).map(referenceKey)).toEqual(['2:255–256', '2:4', '2:6–7', '12:3']);
    });
    it('ignore chiffres isolés, pages, sourates inconnues, désaccords et bornes impossibles', () => {
        const sample = 'p. 2:3 ; [2:3] ; [nom inventé: 5] ; Coran 114:8 ; Coran 1:6–2 ; Coran 250:2 ; [Yusuf 2:3]';
        expect(citedVerses(sample)).toEqual([]);
    });
    it('ne donne de lien individuel que pour les numéros ou les identifications connues présentes', () => {
        const refs = citedHadiths('Rapporté par Muslim. Al-Bukhârî, n° 6205. Al-Bukhârî, n° 6205. Mention pédagogique.', '1:4');
        expect(refs).toEqual([
            {label:'Al-Bukhârî 6205', url:'https://sunnah.com/bukhari:6205', exact:true},
            {label:'Muslim', url:'https://sunnah.com/muslim', exact:false}
        ]);
        expect(citedHadiths('Une date à 2:45. A Muslim community. Muslim 2/45.', '1:4')).toEqual([]);
        expect(citedHadiths('Le titre de roi des rois.', '1:4').map(h => h.url)).toEqual(['https://sunnah.com/bukhari:6205','https://sunnah.com/muslim:2143a']);
        expect(citedHadiths('Le titre de roi des rois.', '2:3')).toEqual([]);
    });
});
