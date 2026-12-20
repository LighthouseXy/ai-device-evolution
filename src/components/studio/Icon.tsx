const icons = {
  moon: <><path d="M20.5 13a8.7 8.7 0 1 1-9.7-9.7 7.3 7.3 0 0 0 9.7 9.7Z"/></>,
  find: <><circle cx="10.6" cy="10.6" r="7.35"/><path d="M16.15 16.15 21.2 21.2"/></>,
  menu: <><path d="M3 8H21M3 16H21"/></>,
  change: <><path d="M4 7h16m-4-4 4 4-4 4m4 6H4m4 4-4-4 4-4"/></>,
  swap: <><path d="M20 8a8.5 8.5 0 0 0-14.3-2.1L3.5 8.3M3.5 3.7v4.7h4.7M4 16a8.5 8.5 0 0 0 14.3 2.1l2.2-2.4m0 4.6v-4.7h-4.7"/></>,
  spark: <><path d="M10.3 4.1c.6 5.45 2.05 7.75 7.9 8.65-5.85.91-7.3 3.22-7.9 8.66-.85-5.44-2.31-7.75-8.06-8.66 5.75-.9 7.21-3.2 8.06-8.65Z"/><path d="M18.5 2v5.8M15.6 4.9h5.8"/></>,
  go: <><path d="M4.5 12h15m-6.4-6.4 6.4 6.4-6.4 6.4"/></>,
  back: <><path d="M19.5 12h-15m6.4-6.4L4.5 12l6.4 6.4"/></>,
  cUp: <><path d="M5.5 18.5l13-13M6 5.5h12.5V18"/></>,
  up: <><path d="M12 20V4M5 11l7-7 7 7"/></>,
  plus: <><path d="M12 4.7v14.6M4.7 12h14.6"/></>,
  chev: <><path d="M9 5.5l6.5 6.5L9 18.5"/></>,
  down: <><path d="M6 9.5l6 6 6-6"/></>,
  share: <><path d="m16.5 4.5 4 4-4 4M20 8.5H9.5A6 6 0 0 0 3.5 14v4.5"/></>,
  chart: <><path d="M3 17.6 9 11l4 3 8-9m-5.5 0H21v5.5"/></>,
  export: <><path d="M7 9H5.25A2.25 2.25 0 0 0 3 11.25v7.5A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75v-7.5A2.25 2.25 0 0 0 18.75 9H17M12 15V2.5M7.75 6.75 12 2.5l4.25 4.25"/></>,
  close: <><path d="M5.5 5.5 18.5 18.5M5.5 18.5 18.5 5.5"/></>,
  feather: <><path d="M3 21 15.5 8.5M5.6 18.4l1-7.5 6.7-6.7a4.95 4.95 0 0 1 7 7l-2.8 2.9h-4.3l2.1 2.1-1.8 1.7-7.9.5Z"/></>,
  lens: <><circle cx="12" cy="12" r="9.25"/><circle cx="12" cy="12" r="5.2"/><path d="M9.5 12a2.5 2.5 0 0 1 2.5-2.5"/></>,
  cam: <><path d="M8 6.5l1.4-2.2h5.2L16 6.5h3.5a2.4 2.4 0 0 1 2.4 2.4v8.6a2.4 2.4 0 0 1-2.4 2.4h-15a2.4 2.4 0 0 1-2.4-2.4V8.9a2.4 2.4 0 0 1 2.4-2.4Z"/><circle cx="12" cy="13" r="4"/><path d="M18.5 9.4h.1"/></>,
  bat: <><rect x="1.5" y="6.5" width="18.4" height="11" rx="2.65"/><path d="M22.6 10.25v3.5M5 10v4m3.6-4v4m3.6-4v4"/></>,
  play: <><rect x="2.4" y="4.6" width="19.2" height="14.8" rx="3.1"/><path d="m10.2 9 5.1 3-5.1 3Z" fill="currentColor"/></>,
  box: <><rect x="5" y="2.3" width="14" height="19.4" rx="3.2"/><path d="M10.4 18.5h3.2"/></>,
  check: <><path d="m4.7 12 5 5L20 6.6"/></>,
  mini: <><circle cx="5.1" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18.9" cy="12" r="1.3" fill="currentColor" stroke="none"/></>,
  remove: <><path d="M3.5 6.2h17M9 6V3.2h6V6M5.5 6.2l1 13.2a1.5 1.5 0 0 0 1.5 1.4h8a1.5 1.5 0 0 0 1.5-1.4l1-13.2M10 10.3v6m4-6v6"/></>,
  info: <><circle cx="12" cy="12" r="9.3"/><path d="M12 11v5.3M12 7.5v.3"/></>,
  source: <><path d="M12 5.3c-3.3-2.1-6.4-2.2-10-.9v14c3.6-1.3 6.7-1.2 10 .9 3.3-2.1 6.4-2.2 10-.9v-14c-3.6-1.3-6.7-1.2-10 .9Zm0 0v14"/></>,
  internet: <><circle cx="12" cy="12" r="9.6"/><ellipse cx="12" cy="12" rx="4.5" ry="9.6"/><path d="M2.5 12h19"/></>,
  arrowdown: <><path d="M12 4v16m7-7-7 7-7-7"/></>,
  lock: <><rect x="4.2" y="10" width="15.6" height="11" rx="2.5"/><path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3m-4.5 4.5V17"/></>,
  left: <><path d="m14.5 5.8-6.2 6.2 6.2 6.2"/></>,
  hist: <><path d="M3.5 4v5h5M3.5 9A9 9 0 1 1 3 14m9-7v5l3.5 2.5"/></>,
  clipboard: <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h.5"/></>,
  day: <><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></>,
};

export type IconName = keyof typeof icons;

export default function Icon({ name, size = 20, stroke = 1.7 }: { name: IconName; size?: number; stroke?: number }) {
  return <svg className={"ic " + name} width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icons[name]}
  </svg>;
}

export function Brand() {
  return <span className="brand">
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <circle cx="18" cy="19" r="15" stroke="currentColor" strokeWidth="2.9"/>
      <path d="M18 1.2v8.3" stroke="currentColor" strokeWidth="2.9" strokeLinecap="round"/>
      <circle cx="18" cy="19" r="4.4" fill="#e58c37"/>
    </svg>
    <span>数码观察站</span>
  </span>;
}
