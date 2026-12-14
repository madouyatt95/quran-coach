// @vitest-environment jsdom
import {beforeEach,expect,it,vi} from 'vitest';
const io=vi.hoisted(()=>({native:true,permission:'granted',schedule:vi.fn(),cancel:vi.fn(),sync:vi.fn(),subscribe:vi.fn()}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>io.native}}));
vi.mock('@capacitor/local-notifications',()=>({LocalNotifications:{checkPermissions:async()=>({display:io.permission}),getPending:async()=>({notifications:[{id:1001},{id:7001}]}),schedule:io.schedule,cancel:io.cancel}}));
vi.mock('./notificationService',()=>({updatePushPreferences:io.sync,subscribeToPush:io.subscribe}));
import {createJSONStorage} from 'zustand/middleware';
import {createMemoryStorage} from '../test/memoryStorage';
import {useNotificationStore} from '../stores/notificationStore';
import {renewNotifications,startNotificationRenewal} from './notificationRenewal';
beforeEach(()=>{useNotificationStore.persist.setOptions({storage:createJSONStorage(createMemoryStorage)});vi.clearAllMocks();io.native=true;io.permission='granted';io.sync.mockResolvedValue(true);useNotificationStore.setState({enabled:true,hadithEnabled:true,challengeEnabled:false});});
it('renews the seven-day prayer schedule on return and leaves a disabled daily category off',async()=>{
    const stop=startNotificationRenewal();
    try{
        await vi.waitFor(()=>expect(io.sync).toHaveBeenCalledTimes(1));
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.waitFor(()=>expect(io.sync).toHaveBeenCalledTimes(2));
        expect(io.schedule).toHaveBeenCalledWith({notifications:[expect.objectContaining({id:2000,schedule:{on:{hour:8,minute:0},repeats:true}})]});
        expect(io.cancel).toHaveBeenCalledWith({notifications:[{id:2001}]});
    }finally{stop();}
});
it('leaves reminders off when permission or consent is absent',async()=>{
    io.permission='denied';await renewNotifications();expect(io.schedule).not.toHaveBeenCalled();
    useNotificationStore.setState({enabled:false});io.permission='granted';await renewNotifications();expect(io.sync).not.toHaveBeenCalled();
});
