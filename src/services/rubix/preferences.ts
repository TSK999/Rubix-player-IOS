import { useApp } from '../../stores/app';
import { useRubixAccount } from './auth';
import { rubixClient } from './client';
import { validAudio } from './protocol';
import type { Json } from './database.types';
/** Only portable DSP settings are synced; output IDs, paths, backgrounds and volume stay local. */
export function portableAudio(){
  const a=useApp.getState().snapshot?.preferences.audio;
  return a?{speed:a.speed,preservePitch:a.preservePitch,eqEnabled:a.eqEnabled,gains:a.gains,preamp:a.preamp,preset:a.preset,reverbEnabled:a.reverbEnabled,reverbMix:a.reverbMix,reverbPreset:a.reverbPreset}:null;
}
export function startPreferenceSync(){
  let user:string|undefined,revision=0,applying=false,busy=false,dirty=false,stopped=false,last='';
  async function pull(){
    if(!user||busy||stopped||!useApp.getState().snapshot)return;busy=true;
    const stamp=user;
    try{
      const {data,error}=await rubixClient().from('player_preferences').select('*').eq('user_id',stamp).maybeSingle();
      if(error||stamp!==user||stopped)return;
      if(data&&data.revision>revision){
        if(dirty){useApp.getState().notify('Audio preferences changed on another device. Local settings are retained; change them again to sync.');dirty=false;revision=data.revision;return;}
        if(validAudio(data.preferences)){
          applying=true;await useApp.getState().updateAudio(data.preferences);last=JSON.stringify(portableAudio());revision=data.revision;
        }
      }
    }catch{/* Playback and device preferences stay usable offline. */}
    finally{applying=false;busy=false;}
  }
  async function push(){
    if(!dirty||busy||!user||stopped)return;const value=portableAudio();if(!value)return;busy=true;
    const stamp=user,expected=revision;
    try{
      const {data,error}=await rubixClient().rpc('player_save_preferences',{expected_revision:expected,value:value as Json});
      if(stamp!==user||stopped)return;
      if(error){if(error.code==='40001'){dirty=false;useApp.getState().notify('Cloud audio settings changed. Local settings are retained; change them again to sync.');revision=0;}return;}
      revision=data;dirty=false;
    }finally{busy=false;}
  }
  const account=()=>{const next=useRubixAccount.getState().session?.user.id;if(next!==user){user=next;revision=0;dirty=false;last=JSON.stringify(portableAudio());void pull();}};
  const offAccount=useRubixAccount.subscribe(account),offApp=useApp.subscribe(()=>{
    const next=JSON.stringify(portableAudio());if(!applying&&next!==last){last=next;if(user)dirty=true;}
  });account();
  const timer=setInterval(()=>{if(dirty)void push().catch(()=>{});else void pull();},30000);
  return()=>{stopped=true;offAccount();offApp();clearInterval(timer);};
}
