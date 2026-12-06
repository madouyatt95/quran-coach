import { expect, it } from 'vitest';
import { mouthAt, soundsToSpeech } from './coachSpeech';

it('uses the actual sound timing to round, open and close the lips during the same word',()=>{
    const speech=soundsToSpeech([
        {id:25,firstMs:95,lastMs:120,confidence:.98},
        {id:36,firstMs:160,lastMs:570,confidence:.99},
        {id:31,firstMs:630,lastMs:820,confidence:.98},
        {id:3,firstMs:880,lastMs:950,confidence:.99},
    ],1300,2)!;
    expect(speech.source).toBe('audio');
    expect(mouthAt(speech,112,1300).right).toBe('closed');
    expect(mouthAt(speech,300,1300).left).toBe('round');
    expect(mouthAt(speech,710,1300).left).toBe('open');
    expect(mouthAt(speech,940,1300).left).toBe('closed');
    expect(mouthAt(speech,1230,1300)).toMatchObject({left:'rest',right:'rest',blend:0});
});

it('overlaps nearby sounds without a snap at the end of the earlier sound', () => {
    const speech=soundsToSpeech([
        {id:25,firstMs:95,lastMs:232,confidence:.98},
        {id:36,firstMs:180,lastMs:570,confidence:.99},
    ],800,1)!;
    expect(mouthAt(speech,128,800)).toMatchObject({left:'closed',right:'round'});
    const halfway=mouthAt(speech,175,800);
    expect(halfway.left).toBe('closed');
    expect(halfway.blend).toBeGreaterThan(.45);
    expect(mouthAt(speech,212,800)).toMatchObject({left:'round',right:'round',blend:0});
});
