import { useEffect, useRef, useState } from "react";
import { focusFirst } from "./arrows.ts";
import { go, href, replace, useRoute } from "./route.ts";
import { Icon } from "./shell.tsx";

export const SEARCH_BOX = "search-box";

/** Results follow the typing after this pause. */
const PAUSE = 120;

/** Always at the top. Typing opens the search page and updates its address. */
export function SearchBox() {
  const route = useRoute();
  const searched = route.page === "search" ? (route.query.get("q") ?? "") : "";
  const [text, setText] = useState(searched);
  const sent = useRef(searched);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The address changed by itself, such as with Back.
  useEffect(() => {
    if (searched === sent.current) return;
    clearTimeout(timer.current);
    sent.current = searched;
    setText(searched);
  }, [searched]);

  const send = (value: string) => {
    clearTimeout(timer.current);
    const q = value.trim();
    const isOpen = window.location.hash.startsWith("#/search");
    if (q === sent.current && isOpen) return;
    sent.current = q;
    const query = new URLSearchParams(isOpen ? route.query : undefined);
    query.set("q", q);
    // One step for Back, however much is typed.
    if (isOpen) replace(href("search", null, query));
    else if (q !== "") go(href("search", null, query));
  };

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        send(text);
        requestAnimationFrame(() => focusFirst());
      }}
    >
      <Icon path="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20" />
      <input
        id={SEARCH_BOX}
        type="search"
        aria-label="Search"
        placeholder="Search titles, people, files"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        dir="auto"
        value={text}
        onChange={(event) => {
          const { value } = event.target;
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => send(value), PAUSE);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.blur();
          else if (event.key !== "ArrowDown" || !focusFirst()) return;
          event.preventDefault();
        }}
      />
    </form>
  );
}
