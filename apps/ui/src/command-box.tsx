/** Ctrl+K: type a title or something to do, and press Enter. */
import { searchCatalog, searchEpisodes, searchable, type ItemTarget } from "@vlm/core";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { GROUPS, keysOf, runAction, useRegisteredActions } from "./actions.ts";
import { useShownCatalog } from "./catalog.ts";
import { Dialog } from "./dialog.tsx";
import { episodeHref, episodePlace } from "./episode-results.tsx";
import { Keys } from "./keys-view.tsx";
import { clickFor } from "./move-sound.ts";
import { itemHref, subtitle } from "./poster.tsx";
import { go, href } from "./route.ts";

const TITLES = 7;
const EPISODES = 5;

interface Choice {
  id: string;
  label: ReactNode;
  more: ReactNode;
  run: () => void;
}

export function CommandBox({
  target,
  onClose,
}: {
  /** What was in focus or open when the box was opened. */
  target: ItemTarget | null;
  onClose: () => void;
}) {
  const catalog = useShownCatalog();
  const { actions, customKeys } = useRegisteredActions();
  const [text, setText] = useState("");
  const [position, setPosition] = useState(0);

  const choices = useMemo((): Choice[] => {
    const words = searchable(text).split(" ").filter(Boolean);
    const commands = actions
      .filter(
        (action) => action.available !== false && !action.silent && (!action.onItem || target),
      )
      .filter((action) => action.id !== "commands")
      .filter((action) => {
        const label = ` ${searchable(action.label)}`;
        return words.every((word) => label.includes(` ${word}`));
      })
      .map((action) => ({ action, keys: keysOf(action, customKeys)[0] }))
      .toSorted(
        (a, b) =>
          GROUPS.indexOf(a.action.group) - GROUPS.indexOf(b.action.group) ||
          Number(!a.keys) - Number(!b.keys),
      )
      .map(({ action, keys }) => {
        return {
          id: action.id,
          label: action.label,
          more: keys && <Keys keys={keys} />,
          run: () => void runAction(action, target),
        };
      });
    if (words.length === 0) return commands;
    // Matches in file names would crowd out the actions.
    const found = searchCatalog(catalog, text, false);
    const titles = found.slice(0, TITLES).map((item) => ({
      id: item.key,
      label: <bdi>{item.name}</bdi>,
      more: <bdi>{subtitle(item)}</bdi>,
      run: () => go(itemHref(item)),
    }));
    const episodes = searchEpisodes(catalog, text)
      .slice(0, EPISODES)
      .map((one) => ({
        id: one.key,
        label: <bdi>{one.name}</bdi>,
        more: <bdi>{episodePlace(one)}</bdi>,
        run: () => go(episodeHref(one)),
      }));
    const all: Choice = {
      id: "search-all",
      label: `Search for “${text.trim()}”`,
      more: null,
      run: () => go(href("search", null, new URLSearchParams({ q: text.trim() }))),
    };
    return [...titles, ...episodes, ...commands, all];
  }, [actions, customKeys, catalog, target, text]);

  const current = Math.min(position, choices.length - 1);
  const choose = (choice: Choice | undefined) => {
    if (!choice) return;
    onClose();
    // The dialog gives the focus back first, and the action may then move it.
    setTimeout(choice.run);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && choices.length > 0) {
      const next = (current + step + choices.length) % choices.length;
      setPosition(next);
      if (next !== current) clickFor(event);
      document.getElementById(`choice-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") choose(choices[current]);
    else return;
    event.preventDefault();
  };

  return (
    <Dialog label="Command box" className="command-box" onClose={onClose}>
      <input
        role="combobox"
        aria-label="A title or something to do"
        aria-expanded="true"
        aria-controls="choices"
        aria-activedescendant={`choice-${current}`}
        placeholder="Type a title or something to do"
        autoComplete="off"
        spellCheck={false}
        dir="auto"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setPosition(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id="choices" role="listbox" aria-label="Choices">
        {choices.map((choice, index) => (
          <li
            key={choice.id}
            id={`choice-${index}`}
            role="option"
            aria-selected={index === current}
            onPointerMove={() => setPosition(index)}
            onClick={() => choose(choice)}
          >
            <span>{choice.label}</span>
            <span className="more">{choice.more}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
