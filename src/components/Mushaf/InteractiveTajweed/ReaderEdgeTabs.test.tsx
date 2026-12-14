// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
import {ReaderEdgeTabs} from './ReaderEdgeTabs';
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('returns on release after another page appears and keeps a short tap for preview',async()=>{
    vi.useFakeTimers();
    class TestPointer extends MouseEvent{pointerId=1}
    vi.stubGlobal('PointerEvent',TestPointer);
    const props={onPages:vi.fn(),onBookmark:vi.fn(),onNotes:vi.fn(),onHold:vi.fn(),onRelease:vi.fn()};
    const host=document.createElement('div'),root=createRoot(host);
    try{
        await act(async()=>root.render(<ReaderEdgeTabs page={42} heldPage={null} {...props}/>));
        const edge=host.querySelector('button')!;edge.setPointerCapture=vi.fn();
        const pointer=(type:string)=>edge.dispatchEvent(new TestPointer(type,{bubbles:true,button:0}));
        const click=()=>edge.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
        await act(async()=>{pointer('pointerdown');vi.advanceTimersByTime(400);});
        expect(props.onHold).toHaveBeenCalledOnce();
        await act(async()=>root.render(<ReaderEdgeTabs page={40} heldPage={42} {...props}/>));
        await act(async()=>{pointer('pointerup');click();});
        expect(props.onRelease).toHaveBeenCalledOnce();expect(props.onPages).not.toHaveBeenCalled();
        await act(async()=>{pointer('pointerdown');pointer('pointerup');click();});
        expect(props.onPages).toHaveBeenCalledOnce();
    }finally{await act(async()=>root.unmount());}
});
