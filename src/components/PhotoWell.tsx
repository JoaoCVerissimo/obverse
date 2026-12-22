import { useEffect, useId, useRef, useState, type DragEvent } from 'react'

interface Props {
  side: 'front' | 'back'
  file: File | null
  onFile: (file: File | null) => void
}

const LEGEND = { front: 'FRONT', back: 'BACK' }

/** A coin-shaped recess that takes a photo by click, by camera or by drop. */
export function PhotoWell({ side, file, onFile }: Props) {
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [over, setOver] = useState(false)

  useEffect(() => {
    setUnreadable(false)
    if (!file) return setPreview(null)
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const drop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const dropped = event.dataTransfer.files[0]
    if (dropped) onFile(dropped)
  }
  const take = (input: HTMLInputElement) => {
    onFile(input.files?.[0] ?? file)
    // Lets the same file be chosen again after it was removed.
    input.value = ''
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={() => picker.current?.click()}
        onDragOver={(event) => {
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        aria-label={file ? `Replace the photo of the ${side}` : `Add a photo of the ${side}`}
        className={`recess relative aspect-square w-full max-w-72 overflow-hidden transition-shadow ${over ? 'ring-4 ring-copper' : 'hover:ring-2 hover:ring-on-felt-muted'}`}
      >
        {preview && !unreadable ? (
          <img src={preview} alt={`The ${side} of your coin`} className="size-full object-cover" onError={() => setUnreadable(true)} />
        ) : (
          <>
            {/* The side is lettered around the rim, like the legend on a coin. */}
            <svg viewBox="0 0 200 200" className="absolute inset-0 size-full" aria-hidden="true">
              <defs>
                <path id={`${id}-rim`} d="M 24 100 A 76 76 0 0 1 176 100" />
              </defs>
              <circle cx="100" cy="100" r="92" fill="none" stroke="var(--on-felt-muted)" strokeOpacity="0.35" strokeDasharray="1.2 4.6" strokeWidth="5" />
              <text fill="var(--on-felt)" fontSize="15" fontWeight="650" letterSpacing="5" style={{ fontStretch: '120%' }}>
                <textPath href={`#${id}-rim`} startOffset="50%" textAnchor="middle">
                  {LEGEND[side]}
                </textPath>
              </text>
            </svg>
            <span className="absolute inset-x-8 top-1/2 -translate-y-1/2 text-[15px] leading-snug text-on-felt-muted">
              {unreadable ? `${file?.name} is ready` : 'Add a photo'}
            </span>
          </>
        )}
      </button>

      <div className="flex min-h-11 items-center gap-2">
        {file ? (
          <button type="button" onClick={() => onFile(null)} className="button text-on-felt hover:bg-felt-deep">
            Remove
          </button>
        ) : (
          <button type="button" onClick={() => camera.current?.click()} className="button hidden border border-on-felt-muted/50 text-on-felt pointer-coarse:inline-flex">
            Use camera
          </button>
        )}
      </div>

      <input ref={picker} type="file" accept="image/*,.heic,.heif" hidden onChange={(event) => take(event.currentTarget)} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => take(event.currentTarget)} />
    </div>
  )
}
