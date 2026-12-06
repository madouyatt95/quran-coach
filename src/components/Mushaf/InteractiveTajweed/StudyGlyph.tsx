import type {MushafWord} from '../../../lib/interactiveMushaf/model';
import {unicodeWord,UNICODE_ARABIC_FONT} from '../../../lib/interactiveMushaf/fontResources';
import type {PageFont,PaperTheme} from '../../../lib/interactiveMushaf/service';
import {ruleVisible,type StudyProfile} from './studyPreferences';
import {fallbackRuleColor} from './glyphStyle';

export interface StudyGlyphAppearance {
    seal: 'rosette' | 'circle' | 'diamond' | 'plain';
}

export function StudyGlyph({word,font,paper,profile,show,width,size,appearance,withNativePalette=false}:{
    word:MushafWord; font:PageFont; paper:PaperTheme; profile:StudyProfile; show:boolean; width:number; size:number;
    appearance?: StudyGlyphAppearance;
    withNativePalette?: boolean;
}) {
    const native = font.mode !== 'unicode';
    if(word.kind==='end') {
        if (appearance && (!native || appearance.seal !== 'rosette')) {
            return <span className="memory-shared-seal" data-seal={appearance.seal}>
                <span>{unicodeWord(word)}</span>
            </span>;
        }
        return <>{native ? word.glyph : unicodeWord(word)}</>;
    }
    const filtered = !show || !profile.colors || !!profile.onlyRule || profile.hiddenRules.length>0;
    if (native) {
        if (!filtered || withNativePalette) return <>{word.glyph}</>;
        if (!word.rules.some(rule=>ruleVisible(rule,profile,show))) {
            return <span style={{filter:paper==='dark'?'brightness(0) invert(1)':'brightness(0)'}}>{word.glyph}</span>;
        }
    }
    const parts = word.tajweedSegments.map(segment=>({...segment,color:ruleVisible(segment.rule,profile,show)?fallbackRuleColor(segment.rule,paper):undefined}));
    const renderSpans = () => parts.map((s,i)=><span key={i} data-tajwid-rule={s.color ? s.rule : undefined} style={{color:s.color}}>
        {s.text}
    </span>);
    if (!native) return <>{renderSpans()}</>;
    // Memorisation measures the actual shaped fallback run in the word box.
    if (appearance) return <span style={{fontFamily:UNICODE_ARABIC_FONT}}>{renderSpans()}</span>;
    // Keep the original measured QCF word box, including words containing several rules.
    const length = Math.max(1,width);
    return <svg width={length} height={size*1.45} aria-hidden="true" style={{overflow:'visible',verticalAlign:'top'}}>
        <text direction="rtl" x={length} y={size} fontFamily={UNICODE_ARABIC_FONT} fontSize={size} textLength={length} lengthAdjust="spacingAndGlyphs" fill="currentColor">
            {parts.map((s,i)=><tspan key={i} data-tajwid-rule={s.color ? s.rule : undefined} fill={s.color}>{s.text}</tspan>)}
        </text>
    </svg>;
}
