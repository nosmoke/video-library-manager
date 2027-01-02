/** Opens the picture of a page over the whole window. Pressing it again closes it. */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLayer } from "./layer.ts";
import { posterAddress } from "./picture-address.ts";
import { Picture, usePicture, type Pictured } from "./poster.tsx";
import { openLayer } from "./route.ts";

interface Addresses {
  name: string;
  /** The one that the page shows already, so that there is something at once. */
  first: string;
  /** The largest there is. */
  full: string | null;
}

export function OpenPicture({
  children,
  ...picture
}: Addresses & {
  /** What is pressed. Without it, the button covers what it is in. */
  children?: ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const onClosed = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        className="open-picture"
        aria-label={`Show the picture of ${picture.name} in full screen`}
        onClick={(event) => {
          // The second click of a double click that closed the picture would open it again.
          if (event.detail > 1) return;
          openLayer();
          setOpen(true);
        }}
      >
        {children}
      </button>
      {isOpen && <FullPicture {...picture} onClosed={onClosed} />}
    </>
  );
}

function FullPicture({ name, first, full, onClosed }: Addresses & { onClosed: () => void }) {
  const { dialog, close } = useLayer(onClosed);
  const button = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  // Enter closes it, as it opened it.
  useLayoutEffect(() => button.current!.focus(), []);
  return (
    <dialog
      ref={dialog}
      className="full-picture"
      aria-label={`Picture of ${name}`}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={close}
    >
      <button ref={button} aria-label="Close the picture" onClick={close}>
        <img src={first} alt="" />
        {full && full !== first && !failed && (
          <img src={full} alt="" decoding="async" onError={() => setFailed(true)} />
        )}
      </button>
    </dialog>
  );
}

/** The poster at the top of a page. Without a picture there is nothing to open. */
export function PagePoster({ item }: { item: Pictured }) {
  const picture = usePicture(item, true);
  const poster = <Picture item={item} {...picture} />;
  const { address, isStill } = picture;
  if (!address) return poster;
  return (
    <OpenPicture
      name={item.name}
      first={address}
      full={isStill ? null : posterAddress(item.posterPath, "full")}
    >
      {poster}
    </OpenPicture>
  );
}
