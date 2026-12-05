"use client";
import { useRef, useState } from "react";
import { registerPush, disablePush } from "@/lib/push-actions";

export function PushControl({audience,shop}:{audience:"student"|"vendor"|"admin";shop?:string}) {
  const [message,setMessage]=useState("");
  const [pending,setPending]=useState(false);
  const changing=useRef(false);
  const key=process.env.NEXT_PUBLIC_VAPID_KEY;
  if (!key) return null;
  async function changeAlerts(enable:boolean) {
    if (changing.current) return;
    changing.current=true;
    setPending(true);
    setMessage("");
    let activationTimeout:ReturnType<typeof setTimeout>|undefined;
    try {
      if (enable) {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
          setMessage("This browser does not support push notifications.");
          return;
        }
        if (await Notification.requestPermission()!=="granted") {
          setMessage("Allow notifications in browser settings to receive alerts.");
          return;
        }
        const registration=await Promise.race([
          navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready),
          new Promise<never>((_, reject)=>{
            activationTimeout=setTimeout(()=>reject(new Error("Service worker activation timed out.")),10000);
          }),
        ]);
        const subscription=await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        if (!await registerPush(audience,shop,subscription.toJSON())) throw new Error("Could not save this device for alerts.");
        setMessage("Device alerts enabled. Manage notification permission in browser settings.");
      } else {
        await disablePush(audience==="student" ? "student" : "staff");
        setMessage("Device alerts disabled for this account.");
      }
    } catch {
      setMessage(enable ? "Could not enable device alerts. Please retry." : "Could not disable device alerts. Please retry.");
    } finally {
      clearTimeout(activationTimeout);
      changing.current=false;
      setPending(false);
    }
  }
  return <div><button type="button" className="button secondary" disabled={pending} onClick={()=>void changeAlerts(true)}>Enable device alerts</button> <button type="button" className="text-link" disabled={pending} onClick={()=>void changeAlerts(false)}>Disable alerts</button>{message && <p role="status">{message}</p>}</div>;
}
