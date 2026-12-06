import {describe,expect,it} from 'vitest';
import {fallbackRuleColor,qcfStudyPaletteCss,qcfTajwidMask} from './glyphStyle';
import {useStudyPreferences} from './studyPreferences';

const profile = useStudyPreferences.getState().memorisation;

describe('QCF V4 Tajwid colors',()=>{
    it('uses the printed colors for source variants and for all three paper themes',()=>{
        expect(fallbackRuleColor('ghunnah','sepia')).toBe('#09B000');
        expect(fallbackRuleColor('qalaqah','dark')).toBe('#00DEFF');
        expect(fallbackRuleColor('madda_obligatory_monfasel','light')).toBe('#F40000');
        expect(fallbackRuleColor('madda_permissible','sepia')).toBe('#E67B00');
    });

    it('removes just the qalqalah color from the font palette',()=>{
        const mask=qcfTajwidMask(['ghunnah','qalaqah'],{...profile,hiddenRules:['qalqalah']},true)!;
        const css=qcfStudyPaletteCss('QuranCoachQCF4Page3_colrv1','sepia',[mask,mask]);
        expect(css).toContain('base-palette: 2; override-colors: 8 #211a12;');
        expect(css.match(/@font-palette-values/g)).toHaveLength(1);
    });

    it('uses tagged text when one of two rules sharing the same native color is disabled',()=>{
        const choices={...profile,hiddenRules:['ikhfa']};
        expect(qcfTajwidMask(['ghunnah'],choices,true)).toBe(0);
        expect(qcfTajwidMask(['ikhafa'],choices,true)).not.toBe(0);
        expect(qcfTajwidMask(['ghunnah','ikhafa'],choices,true)).toBeNull();
    });
});
