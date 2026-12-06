import { expect, it } from 'vitest';
import { pronunciationProgress, pronunciationReference } from './pronunciationFeedback';

it('follows the reference when the model emits one stream without separators', () => {
    const reference=pronunciationReference([2,32,26,31,1,24,31,10,35,26,31,1,23,31,21,31,11,36],1);
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10])).toEqual({position:2,complete:false});
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10,35,26,31,23,31,21,31,11,36])).toEqual({position:3,complete:true});
    expect(pronunciationProgress(reference,[5,6,7,8,7])).toEqual({position:0,complete:false});
});
