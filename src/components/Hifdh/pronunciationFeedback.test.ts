import { expect, it } from 'vitest';
import { pronunciationProgress, pronunciationReference } from './pronunciationFeedback';

it('follows the reference when the model emits one stream without separators', () => {
    const reference=pronunciationReference([2,32,26,31,1,24,31,10,35,26,31,1,23,31,21,31,11,36],1);
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10])).toEqual({position:2,complete:false});
    expect(pronunciationProgress(reference,[2,32,26,31,24,33,10,35,26,31,23,31,21,31,11,36])).toEqual({position:3,complete:true});
    expect(pronunciationProgress(reference,[5,6,7,8,7])).toEqual({position:0,complete:false});
});

it('recovers smoothly in forgiving tracking mode after an initial hiccup or stumble', () => {
    const reference=pronunciationReference([2,31,24,31,25,1,28,31,6,31,19,31,24,1,23,31,28,31,9,31,27,31,25,1,21,35,1,4,31,16,31,24,35,24],1);
    // Dropped initial hamza on word 1 (3 consonants still match)
    expect(pronunciationProgress(reference,[24,25,28],{forgiving:true,minWord:1})).toEqual({position:2,complete:false});
    // Reciter stumbled/repeated in the middle, then clearly pronounced word 3 -> resyncs forward
    expect(pronunciationProgress(reference,[9,9,9,9,23,28,9,27,25],{forgiving:true,minWord:2})).toEqual({position:3,complete:false});
});
