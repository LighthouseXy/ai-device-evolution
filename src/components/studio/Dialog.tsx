"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import Icon from "./Icon";

export default function Dialog({ title, children, className = "", onClose }: {
  title: ReactNode; children: ReactNode; className?: string; onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    el.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  return <dialog ref={modal} className={"studio-modal dialog " + className} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <div className="handle" aria-hidden="true"/>
    <div className="flex dialoghead">
      <h2 id={id}>{title}</h2>
      <button type="button" className="flex dismiss" aria-label="关闭" onClick={onClose}><Icon name="close" size={19}/></button>
    </div>
    {children}
  </dialog>;
}
