import {describe,expect,it} from 'vitest';
import {scoreQuranLabTake,type QuranLabHead,type QuranLabHeadName,type QuranLabTake} from './quranLabFeedback';

function head(path:number[]):QuranLabHead {
    return {frames:path.length,classes:38,values:path.flatMap(unit=>Array.from({length:38},(_,candidate)=>candidate===unit?0:-14))};
}

const context='test_context';
const fusion={heads:['log_probs','inter1_log_probs'],a:{default:0.8},inter1_prep:"word bar merged into blank",clip:[-30,30]};
function vowelTake(status='validated', observed=[3,33,7,32]):QuranLabTake {
    const readout=head(observed);
    return {
        units:[3,31,1,7,32],
        heads:new Map<QuranLabHeadName,QuranLabHead>([['log_probs',readout],['inter1_log_probs',readout]]),
        calibration:{classes:['vowel_sub'],contexts:{[context]:{fusion,sites:{vowel_sub:{status,thresholds:{strict:4}}}}}},
        context,
    };
}

describe('Quran Lab pronunciation feedback',()=>{
    it('scores the identified internal vowel on the heads of a live window', () => {
        const take=vowelTake();
        const observed=head([0,8,8,33,33,24,24,0]);
        expect(scoreQuranLabTake({...take,units:[8,31,24],liveVowel:1,heads:{get:()=>observed}}).findings)
            .toMatchObject([{unit:1,word:1,expected:31,heard:33}]);
        expect(scoreQuranLabTake({...take,units:[8,33,24],liveVowel:1,heads:{get:()=>observed}}).findings)
            .toEqual([]);
    });
    it('requires agreeing whole-take heads and identifies the expected word and vowel',()=>{
        expect(scoreQuranLabTake(vowelTake())).toEqual({status:'checked', checks:['vowel_sub'],findings:[
            {kind:'haraka',check:'vowel_sub',word:1,unit:1,expected:31,heard:33,experimental:false},
        ]});
        const clean=vowelTake('validated',[3,31,7,32]);
        expect(scoreQuranLabTake(clean)).toMatchObject({status:'checked',findings:[]});
        expect(scoreQuranLabTake({...clean,heads:{get:()=>undefined}})).toMatchObject({status:'unsupported',findings:[]});
    });

    it('requires the loaded context and deliberate opt-in to show unverified findings',()=>{
        const take=vowelTake('unverified');
        expect(scoreQuranLabTake(take)).toMatchObject({status:'insufficient',findings:[]});
        expect(scoreQuranLabTake({...take,allowExperimental:true}).findings).toMatchObject([{experimental:true}]);
        expect(scoreQuranLabTake({...take,context:'different',allowExperimental:true})).toMatchObject({status:'unsupported',findings:[]});
        expect(scoreQuranLabTake({...vowelTake('off'),allowExperimental:true}).findings).toEqual([]);
    });

    it('requires a joined reference and honors calibrated timing and shadda annotations',()=>{
        const heads=new Map<QuranLabHeadName,QuranLabHead>([
            ['timing_log_probs',head([3,31,7,34,34,34,34,34,34,11,32,12])],
            ['gem',{frames:12,classes:2,values:Array.from({length:12},()=>[.9,.1]).flat()}],
        ]);
        const take:QuranLabTake={
            units:[3,31,7,34,11,32,12],heads,context,
            calibration:{contexts:{[context]:{
                madd:{status:'validated',min_short_vowels:2,cuts:{fixed2:{'2|4':3,'4|6':5}}},
                gemination:{status:'validated',tau:.7},
            }}},
            annotations:{lengthening:[{unit:3,class:'fixed2',scoring:[2]}],geminate:[2]},
        };
        expect(scoreQuranLabTake(take).findings).toEqual([
            {kind:'madd',check:'madd',word:1,unit:3,expected:34,counts:[2],heard:6,experimental:false,fromMs:60,toMs:180},
            {kind:'shadda',check:'gemination',word:1,unit:2,experimental:false,fromMs:40,toMs:60},
        ]);
        expect(scoreQuranLabTake({...take,annotations:undefined}).findings).toEqual([]);
    });

    it('uses the calibrated burst head for qalqala only after explicit experimental opt-in',()=>{
        const path=[3,31,9,7,32,12];
        const frames=[...path,0,0,0,0,0,0,0,0,0,0,0,0];
        const take:QuranLabTake={
            units:path,
            context,
            calibration:{contexts:{[context]:{qalqalah:{status:'unverified',tau:.4}}}},
            heads:new Map<QuranLabHeadName,QuranLabHead>([
                ['timing_log_probs',head(frames)],
                ['attr_qalqalah',{frames:frames.length,classes:3,values:frames.flatMap(()=>[.86,.09,.05])}],
            ]),
        };
        expect(scoreQuranLabTake(take).findings).toEqual([]);
        const afterConsent=scoreQuranLabTake({...take,allowExperimental:true});
        expect(afterConsent.findings).toMatchObject([{kind:'qalqalah',unit:2,word:1,experimental:true}]);
    });
});
