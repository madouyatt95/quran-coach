import { useEffect, useState } from 'react';

export type HifdhInterfaceVersion = 'modern' | 'classic';

const STORAGE_KEY = 'qc_hifdh_interface_version';
const CHANGE_EVENT = 'qc-hifdh-interface-version-change';

export function readHifdhInterfaceVersion(): HifdhInterfaceVersion {
    try {
        const val = localStorage.getItem(STORAGE_KEY);
        return val === 'classic' ? 'classic' : 'modern';
    } catch {
        return 'modern';
    }
}

export function setHifdhInterfaceVersion(next: HifdhInterfaceVersion) {
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function useHifdhInterfaceVersion(): [HifdhInterfaceVersion, (next: HifdhInterfaceVersion) => void] {
    const [version, setVersionState] = useState<HifdhInterfaceVersion>(readHifdhInterfaceVersion);

    useEffect(() => {
        const onChange = () => setVersionState(readHifdhInterfaceVersion());
        window.addEventListener(CHANGE_EVENT, onChange);
        window.addEventListener('storage', onChange);
        return () => {
            window.removeEventListener(CHANGE_EVENT, onChange);
            window.removeEventListener('storage', onChange);
        };
    }, []);

    return [version, setHifdhInterfaceVersion];
}
