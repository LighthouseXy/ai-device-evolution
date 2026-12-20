import { useId } from "react";
import { capacityLabel, type StudioChoice, type StudioDevice } from "@/lib/studio-compare";
import Icon from "./Icon";
import { ModelPhoto } from "./StudioImage";

export function Dot({ tone }: { tone: string }) {
  return <i className="dot" style={{ backgroundColor: tone }} aria-hidden="true"/>;
}

export function ConfigLine({ device }: { device: StudioDevice }) {
  return <>
    {device.color && <><Dot tone={device.tone}/>{device.color}</>}
    {device.color && device.storage && <i aria-hidden="true"/>}
    {capacityLabel(device.storage) || (!device.color && device.year + " 年")}
  </>;
}

export function DeviceRow({ device, already = false, onChoose }: { device: StudioChoice; already?: boolean; onChoose: () => void }) {
  return <button type="button" className="flex resultRow" disabled={already} onClick={onChoose}>
    <span className="swatch"><ModelPhoto device={device}/></span>
    <span className="result-copy"><strong>{device.model}</strong><span className="fine">{device.summary}</span></span>
    {already ? <span className="flex already"><Icon name="check" size={15}/>已选</span>
      : <span className="flex addone"><Icon name="plus" size={19}/></span>}
  </button>;
}

export function Dimension({ device }: { device: StudioDevice }) {
  const id = useId().replace(/:/g, "");
  if (!device.dimensions) return null;
  const [height, width, thickness] = device.dimensions;
  const scale = 1.27, h = height*scale, w = width*scale, t = thickness*scale;
  const x = 100.5 - w/2, y = 218-h, side = 170-t/2;
  const shade = device.color === "天蓝色" ? "#607e97" : device.color === "星宇橙色" ? "#b35a28" : "#677c65";
  return <svg viewBox="0 0 210 263" className="dim" role="img" aria-label={device.model + " 高 " + height + " 毫米，宽 " + width + " 毫米，厚 " + thickness + " 毫米"}>
    <defs>
      <linearGradient id={id + "surface"} x1="0" x2=".89" y1=".2" y2=".64">
        <stop stopColor={device.tone} stopOpacity=".25"/><stop offset=".47" stopColor={device.tone} stopOpacity=".11"/><stop offset="1" stopColor={device.tone} stopOpacity=".37"/>
      </linearGradient>
      <linearGradient id={id + "edge"}>
        <stop stopColor={shade} stopOpacity=".6"/><stop offset=".35" stopColor={device.tone}/><stop offset="1" stopColor={shade} stopOpacity=".67"/>
      </linearGradient>
    </defs>
    <g stroke={shade} strokeWidth="1.15" strokeLinecap="round" fill="none">
      <rect x={x} y={y} width={w} height={h} rx={w*.152} fill={`url(#${id}surface)`}/>
      <rect x={x+2.6} y={y+2.6} width={w-5.2} height={h-5.2} rx={w*.13} opacity=".48"/>
      <path d={`M${x-1.2} ${y+38}v7m0 10v15m0 6v15M${x+w+1.2} ${y+59}v22`}/>
      <rect x={87.5} y={y+7} width="26" height="6" rx="3" fill={shade} opacity=".7" stroke="none"/>
      <rect x={side} y={y} width={t} height={h} rx={t*.38} fill={`url(#${id}edge)`}/>
      <path d={`M${side} ${y+13}h-3q-1.5 0-1.5 1.8v${thickness < 7 ? 23 : 36}q0 1.7 1.5 1.7h3M${side-4.5} ${y+17}h-2v14h2${device.zoom ? "m0 4h-2v14h2" : ""}`} fill={device.tone} fillOpacity=".46"/>
      <rect x={side+t*.28} y={y+60} width={t*.44} height="24" rx="1.5" strokeWidth=".85" fill="#fff" fillOpacity=".67"/>
      <rect x={side+t*.29} y={y+h-58} width={t*.42} height="26" rx="1.5" strokeWidth=".85" fill="#fff" fillOpacity=".53"/>
    </g>
    <g fill="none" stroke="#929d96" strokeWidth=".85">
      <path d={`M${x-9} ${y}H21m0 -3v6m0 -3V218m0 -3v6m0 -3H${x-9} M${x} 231v9m0 -4.5h${w}m0 -4.5v9`}/>
    </g>
    <g fontSize="15" fontWeight="460" fill="#52615a" textAnchor="middle">
      <rect x="4" y={y+h*.5-43} width="33" height="86" fill="#f4f5f2"/>
      <text transform={`translate(26,${y+h*.5}) rotate(-90)`}>{height} mm</text>
      <rect x="67" y="222" width="67" height="25" fill="#f4f5f2"/>
      <text x="100.5" y="241">{width} mm</text>
    </g>
  </svg>;
}

const lenses: Record<string, [number, number, string]> = {
  "iphone-air": [353,45,"天蓝色"], "iphone-17-pro": [886,77,"星宇橙色"], "iphone-17": [1420,77,"鼠尾草绿色"],
};

export function Figure({ devices, camera }: { devices: StudioDevice[]; camera?: boolean }) {
  if (devices.length !== 2 || devices.some(device => !lenses[device.id] || !device.dimensions)) return null;
  if (camera && devices.some(device => lenses[device.id][2] !== device.color)) return null;
  return <div className={"figure " + (camera ? "lenses" : "dims")}>
    {devices.map(device => {
      const [x,y] = lenses[device.id];
      return <div key={device.id} className="flex vside">
        {camera ? <svg className="optics" viewBox={`${x-240} ${y-12} 480 275`} role="img" aria-label={device.model + " 相机示意图"}>
          <image href="/studio/models.webp" width="1774" height="887"/>
        </svg> : <Dimension device={device}/>}
      </div>;
    })}
  </div>;
}
