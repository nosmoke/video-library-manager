/** Short details in a row, such as the year and the length, each with its own background. */
export interface Fact {
  text: string;
  /** Stands out from the others. */
  isStrong?: boolean;
}

/** Of music without a picture, which is among the music videos. */
export const AUDIO_ONLY = "Audio only";

export function Facts({
  facts,
}: {
  facts: readonly (Fact | string | number | null | false | undefined)[];
}) {
  const shown = facts.flatMap((fact) =>
    !fact ? [] : typeof fact === "object" ? [fact] : [{ text: String(fact) }],
  );
  if (shown.length === 0) return null;
  return (
    <ul className="facts">
      {shown.map(({ text, isStrong }: Fact) => (
        <li key={text} className={isStrong ? "strong" : undefined}>
          {text}
        </li>
      ))}
    </ul>
  );
}
