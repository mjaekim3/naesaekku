import {test,expect,vi} from "vitest";
test("speaker threshold slider saves the new value before busy-state redraw and restores the saved value on failure",async()=>{
  const elements=new Map();
  const get=id=>{
    if(!elements.has(id))elements.set(id,{value:"",textContent:"",disabled:false,hidden:false,classList:{toggle(){}},replaceChildren(){},querySelectorAll(){return []}});
    return elements.get(id);
  };
  const speaker={available:true,locked:false,enabled:false,modelReady:true,profiles:[],threshold:.55};
  const status=()=>({commands:[],modelReady:true,sensitivity:40,speaker:{...speaker}});
  const save=vi.fn(async value=>{speaker.threshold=value;return status();});
  vi.stubGlobal("document",{querySelector:get,getElementById:get});
  vi.stubGlobal("window",{voiceDesktop:{status:async()=>status(),speakerThreshold:save,onStop(){}},addEventListener(){}});
  try{
    await import("../src/voice.js");
    const slider=get("speaker-threshold");
    expect(slider.disabled).toBe(false);
    expect(Number(slider.value)).toBe(55);
    slider.value="75";slider.oninput();
    expect(get("speaker-threshold-value").textContent).toBe("75%");
    await slider.onchange();
    expect(save).toHaveBeenCalledWith(.75);
    expect(Number(slider.value)).toBe(75);
    expect(slider.disabled).toBe(false);
    save.mockRejectedValueOnce(Error("disk failure"));
    slider.value="45";slider.oninput();await slider.onchange();
    expect(save).toHaveBeenLastCalledWith(.45);
    expect(Number(slider.value)).toBe(75);
    expect(get("speaker-threshold-value").textContent).toBe("75%");
  }finally{vi.unstubAllGlobals();}
});
