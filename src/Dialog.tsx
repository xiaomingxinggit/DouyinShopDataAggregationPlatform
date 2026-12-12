import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon } from './art'

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={close}>
    <header>
      <h2>{title}</h2>
      <button onClick={close} className="icon-button" aria-label="关闭"><Icon name="close" size={21}/></button>
    </header>
    {children}
  </dialog>
}
