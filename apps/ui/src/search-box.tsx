import { useEffect, useRef, useState } from "react";
import { focusFirst } from "./arrows.ts";
import { ALL_EPISODES } from "./episode-results.tsx";
import { clickFor } from "./move-sound.ts";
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
  const box = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The address changed by itself, such as with Back.
  useEffect(() => {
    if (searched === sent.current) return;
    clearTimeout(timer.current);
    sent.current = searched;
    setText(searched);
  }, [searched]);
  // What was typed just before leaving the search does not open it again.
  const isSearching = route.page === "search";
  const wasSearching = useRef(isSearching);
  useEffect(() => {
    if (wasSearching.current && !isSearching) {
      clearTimeout(timer.current);
      sent.current = "";
      setText("");
    }
    wasSearching.current = isSearching;
  }, [isSearching]);

  const send = (value: string) => {
    clearTimeout(timer.current);
    const q = value.trim();
    const isOpen = window.location.hash.startsWith("#/search");
    if (q === sent.current && isOpen) return;
    sent.current = q;
    const query = new URLSearchParams(isOpen ? route.query : undefined);
    query.set("q", q);
    query.delete(ALL_EPISODES);
    // One step for Back, however much is typed.
    if (isOpen) replace(href("search", null, query));
    else if (q !== "") go(href("search", null, query));
  };

  /** Empties the box to type something else, or leaves it when it is empty already. */
  const clear = () => {
    if (text === "") {
      box.current?.blur();
      return;
    }
    setText("");
    send("");
    box.current?.focus();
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
        ref={box}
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
          else if (event.key === "ArrowDown" && focusFirst()) clickFor(event);
          else return;
          event.preventDefault();
        }}
      />
      <button
        type="button"
        className="clear-search"
        aria-label="Clear the search"
        title="Clear the search"
        // The box keeps the focus, or the top bar would change under the finger.
        onMouseDown={(event) => event.preventDefault()}
        onClick={clear}
      >
        <Icon path="M7 7l10 10M17 7L7 17" />
      </button>
    </form>
  );
}
