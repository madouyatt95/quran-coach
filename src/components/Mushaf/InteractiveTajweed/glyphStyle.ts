import type { PaperTheme } from '../../../lib/interactiveMushaf/fontResources';
import { canonicalTajwidRule } from '../../../lib/interactiveMushaf/tajwidRules';
import { ruleVisible, type StudyProfile } from './studyPreferences';

type ColorGroup = {
    label: string;
    paletteSlots: number[];
    shades: Record<PaperTheme, string>;
    rules: string[];
};

// Quran Foundation's QCF V4 color key. Both red madd classes and the slot
// assignments were checked against actual QCF fonts and word annotations.
export const tajwidColorGroups: ColorGroup[] = [
    {label:'Lettres non prononcées', paletteSlots:[1,2,15], shades:{light:'#A5A5A5',sepia:'#ABABAB',dark:'#999999'},
        rules:['silent','ham_wasl','laam_shamsiyah','idgham_wo_ghunnah','idgham_mutajanisayn','idgham_mutaqaribayn']},
    {label:'Madd naturel', paletteSlots:[5], shades:{light:'#CE9E00',sepia:'#C09725',dark:'#FFC1E0'}, rules:['madda_normal']},
    {label:'Madd permis', paletteSlots:[4], shades:{light:'#FF7B00',sepia:'#E67B00',dark:'#FF8E3B'}, rules:['madda_permissible']},
    {label:'Madd lié et madd séparé', paletteSlots:[9], shades:{light:'#F40000',sepia:'#FF0000',dark:'#FF5E8E'}, rules:['madda_obligatory','madda_separated']},
    {label:'Madd nécessaire', paletteSlots:[3], shades:{light:'#B50000',sepia:'#B7001C',dark:'#E30000'}, rules:['madda_necessary']},
    {label:'Nasalisation · ghunnah, ikhfa, iqlab et idgham avec ghunnah', paletteSlots:[6],
        shades:{light:'#09B000',sepia:'#09B000',dark:'#26B55D'},
        rules:['ghunnah','ikhafa','ikhafa_shafawi','iqlab','idgham_ghunnah','idgham_shafawi']},
    {label:'Qalqalah', paletteSlots:[8], shades:{light:'#2FADFF',sepia:'#00B4E0',dark:'#00DEFF'}, rules:['qalqalah']},
    {label:'Tafkhim · prononciation emphatique', paletteSlots:[7], shades:{light:'#3F48E6',sepia:'#134FE1',dark:'#3C84D5'}, rules:['tafkhim']},
];
const groupByRule = new Map(tajwidColorGroups.flatMap(group => group.rules.map(rule => [rule,group] as const)));
const allGroups = (1 << tajwidColorGroups.length) - 1;
const paperPalette: Record<PaperTheme, number> = {light:0,dark:1,sepia:2};

export function fallbackRuleColor(rule: string | null, paper: PaperTheme) {
    return rule ? groupByRule.get(canonicalTajwidRule(rule))?.shades[paper] : undefined;
}

/** When visible and hidden rules share one native color in the same word,
 * the tagged spans can distinguish them. Null selects that rendering. */
export function qcfTajwidMask(wordRules: string[], profile: StudyProfile, show: boolean): number | null {
    if (!profile.colors || !show) return allGroups;
    if (!profile.onlyRule && !profile.hiddenRules.length) return 0;
    const rules = wordRules.map(canonicalTajwidRule);
    let mask = 0;
    for (const [index, group] of tajwidColorGroups.entries()) {
        const present = rules.filter(rule => group.rules.includes(rule));
        if (!group.rules.some(rule => ruleVisible(rule,profile,true)) ||
            (profile.onlyRule && group.rules.length > 1 && !present.some(rule => ruleVisible(rule,profile,true)))) {
            mask |= 1 << index;
            continue;
        }
        if (present.some(rule => !ruleVisible(rule,profile,true))) {
            if (present.some(rule => ruleVisible(rule,profile,true))) return null;
            mask |= 1 << index;
        }
    }
    return mask;
}

export function qcfStudyPaletteName(family: string, paper: PaperTheme, mask: number) {
    return `--iq-study-${family.replace(/[^\w-]/g,'-')}-${paper}-${mask}`;
}

export function qcfStudyPaletteCss(family: string, paper: PaperTheme, masks: number[]) {
    const ink = paper === 'dark' ? '#fbf3dc' : '#211a12';
    const unique = new Set(masks.filter(mask => mask > 0));
    return Array.from(unique, mask => {
        const overrides = tajwidColorGroups.flatMap((group,i) =>
            mask & (1 << i) ? group.paletteSlots.map(slot => `${slot} ${ink}`) : []);
        return `@font-palette-values ${qcfStudyPaletteName(family,paper,mask)} { font-family: "${family}"; base-palette: ${paperPalette[paper]}; override-colors: ${overrides.join(', ')}; }`;
    }).join('\n');
}
