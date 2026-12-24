import type { OwnerInput } from '../../shared/types.ts'

/** What only the owner can know. The names are the ones the server reads. */
export function OwnerFields({ owner }: { owner?: OwnerInput }) {
  return (
    <>
      <label className="block text-[15px] font-medium">
        Weight in g <span className="font-normal text-muted">(optional)</span>
        <input name="weight" inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" title="A number, such as 12 or 11.95" defaultValue={owner?.weightGrams ?? ''} className="field mt-1" />
      </label>
      <label className="block text-[15px] font-medium">
        Diameter in mm <span className="font-normal text-muted">(optional)</span>
        <input name="diameter" inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" title="A number, such as 29 or 28.9" defaultValue={owner?.diameterMm ?? ''} className="field mt-1" />
      </label>
      <label className="block text-[15px] font-medium">
        Anything you know about it <span className="font-normal text-muted">(optional)</span>
        <input name="note" maxLength={500} defaultValue={owner?.note ?? ''} className="field mt-1" />
      </label>
    </>
  )
}
