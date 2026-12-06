import { useEffect, useRef } from 'react';
import type { HTMLAttributes } from 'react';
import type { Ayah } from '../../../types';

export interface VerseSelection { ayah: Ayah; x: number; y: number }
/** Capture clicks before word handlers: releasing a hold or a scroll must never play audio. */
export function useVersePress(onHold: (selection: VerseSelection) => void, scope: number, touchRelease = false) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const gesture = useRef<{x:number;y:number;id:number} | null>(null);
    const suppressClick = useRef(false);
    const touch = useRef<{x:number;y:number;id:number;started:number} | null>(null);
    const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
    useEffect(() => () => { cancel(); gesture.current = null; touch.current = null; }, [scope]);
    return (ayah: Ayah, onWordHold = onHold): HTMLAttributes<HTMLElement> => ({
        onPointerDown: e => {
            cancel();
            if (!e.isPrimary || e.button !== 0) return;
            suppressClick.current = false;
            if (touchRelease && e.pointerType==='touch') return;
            if ((e.target as HTMLElement).closest('button,a,input,select')) return;
            const {clientX:x,clientY:y,pointerId:id} = e;
            gesture.current = {x,y,id};
            timer.current = setTimeout(() => {
                suppressClick.current = true;
                onWordHold({ayah,x,y});
            }, 500);
        },
        onPointerMove: e => {
            const start = gesture.current;
            if (start && (Math.hypot(e.clientX-start.x,e.clientY-start.y) > 10 || e.pointerId !== start.id)) {
                cancel(); suppressClick.current = true;
            }
        },
        onPointerUp: () => {cancel(); gesture.current = null;},
        onPointerCancel: e => {
            if (touchRelease && e.pointerType==='touch') return;
            cancel(); gesture.current = null; suppressClick.current = true;
        },
        onPointerLeave: () => {cancel();},
        onTouchStart: touchRelease ? e => {
            const start=e.touches.length===1 ? e.changedTouches[0] : null;
            touch.current=start ? {x:start.clientX,y:start.clientY,id:start.identifier,started:performance.now()} : null;
            suppressClick.current=false;
        } : undefined,
        onTouchMove: touchRelease ? e => {
            const start=touch.current;
            const point=e.touches.length===1 ? e.touches[0] : null;
            if (start && (!point || point.identifier!==start.id || Math.hypot(point.clientX-start.x,point.clientY-start.y)>10)) {
                touch.current=null;
                suppressClick.current=true;
            }
        } : undefined,
        onTouchEnd: touchRelease ? e => {
            const start=touch.current;
            touch.current=null;
            if (!start || e.changedTouches[0]?.identifier!==start.id || e.touches.length || performance.now()-start.started<500) return;
            suppressClick.current=true;
            onWordHold({ayah,x:start.x,y:start.y});
        } : undefined,
        onTouchCancel: touchRelease ? () => { touch.current=null; suppressClick.current=true; } : undefined,
        onClickCapture: e => { if (suppressClick.current) {e.preventDefault();e.stopPropagation();} },
        onContextMenu: e => {
            if ((e.target as HTMLElement).closest('button,a,input,select')) return;
            e.preventDefault(); cancel(); suppressClick.current = true;
            if (touchRelease && touch.current) return;
            onWordHold({ayah,x:e.clientX,y:e.clientY});
        },
        onKeyDown: e => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                onWordHold({ayah,x:rect.left+rect.width/2,y:rect.top});
            }
        },
    });
}
