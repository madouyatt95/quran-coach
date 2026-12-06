import {useEffect,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft,X} from 'lucide-react';

export function MemorySheet({title,children,onClose,onBack,actions}:{title:string;children:ReactNode;onClose:()=>void;onBack?:()=>void;actions?:ReactNode}){
    const ref=useRef<HTMLDialogElement>(null);
    const backdropPress=useRef(false);
    useEffect(()=>{
        const dialog=ref.current, trigger=document.activeElement as HTMLElement|null;
        dialog?.showModal();
        return ()=>{dialog?.close();if(trigger?.isConnected)trigger.focus({preventScroll:true});};
    },[]);
    return createPortal(<dialog ref={ref} aria-label={title} className="memory-sheet" data-fixed-actions={actions?true:undefined} onCancel={e=>{e.preventDefault();onClose();}}
        onPointerDown={e=>{backdropPress.current=e.target===e.currentTarget;}}
        onClick={e=>{
            const startedOnBackdrop=backdropPress.current;
            backdropPress.current=false;
            if(!startedOnBackdrop||e.target!==e.currentTarget)return;
            const r=e.currentTarget.getBoundingClientRect();
            if(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right)onClose();
        }}>
        <header>
            <span className="memory-handle" aria-hidden="true"/>
            {onBack&&<button aria-label="Retour au tajwid" onClick={onBack}><ArrowLeft size={20}/></button>}
            <h2>{title}</h2>
            <button aria-label="Fermer" onClick={onClose}><X size={20}/></button>
        </header>
        {actions&&<div className="memory-sheet-fixed">{actions}</div>}
        <div className="memory-sheet-body">{children}</div>
    </dialog>,document.body);
}
