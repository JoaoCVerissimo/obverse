import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

const changed = new EventTarget()

export function go(path: string, options: { replace?: boolean } = {}): void {
  history[options.replace ? 'replaceState' : 'pushState'](null, '', path)
  changed.dispatchEvent(new Event('change'))
  scrollTo(0, 0)
}

const subscribe = (notify: () => void) => {
  addEventListener('popstate', notify)
  changed.addEventListener('change', notify)
  return () => {
    removeEventListener('popstate', notify)
    changed.removeEventListener('change', notify)
  }
}
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname)

export function Link({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const onClick = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    go(href)
  }
  return <a href={href} onClick={onClick} {...rest} />
}
