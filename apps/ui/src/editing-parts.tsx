/** Turning editing on with the PIN, and off again. See editing.ts. */
import { useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "./dialog.tsx";
import {
  ask,
  isPin,
  isEditing,
  matchesPin,
  savePin,
  startEditing,
  stopEditing,
  useAsked,
  useEditing,
  whenEditing,
  type Asked,
} from "./editing.ts";
import { confirmOwner, services } from "./firebase.ts";
import { ICONS } from "./icons.ts";
import { notify } from "./notices.tsx";
import { href, replace, type Route } from "./route.ts";
import { describeSignInError } from "./session.ts";
import { useSharedSettings, type Store } from "./shared-settings.ts";
import { Icon } from "./shell.tsx";
import { useWatching } from "./watching.ts";

/** For a page that manages the library. Without editing, it only says how to turn that on. */
export function WhileEditing({ children }: { children: ReactNode }) {
  if (useEditing()) return children;
  return (
    <section className="empty">
      <h1>Editing is off</h1>
      <p>This page changes the library or the app, so it needs the PIN.</p>
      <button className="primary" onClick={() => whenEditing(() => {})}>
        Turn on editing…
      </button>
    </section>
  );
}

/** For the menu. */
export function EditingSwitch({ before }: { before: () => void }) {
  const editing = useEditing();
  return (
    <button
      className="editing-switch"
      onClick={() => {
        before();
        if (editing) stopEditing();
        else whenEditing(() => {});
      }}
    >
      <Icon path={editing ? ICONS.unlocked : ICONS.locked} />
      {editing ? "Turn off editing" : "Turn on editing…"}
    </button>
  );
}

/** For the top bar: says on every page that editing is on. */
export function EditingSign() {
  if (!useEditing()) return null;
  return (
    <button
      className="editing-sign"
      aria-label="Turn off editing"
      title="Editing is on. Turn it off"
      onClick={stopEditing}
    >
      <Icon path={ICONS.unlocked} />
    </button>
  );
}

/** In the address of a title, video or disc while its editing buttons are shown. */
const OPEN = "edit";
const addressWith = (route: Route, isOpen: boolean) => {
  const query = new URLSearchParams(route.query);
  if (isOpen) query.set(OPEN, "1");
  else query.delete(OPEN);
  return href(route.page, route.id, query);
};

/** Shows or hides the editing buttons of what is open. */
export function toggleEditButtons(route: Route): void {
  const isOpen = isEditing() && route.query.has(OPEN);
  whenEditing(() => replace(addressWith(route, !isOpen)));
}

export const useEditButtons = (route: Route): boolean => useEditing() && route.query.has(OPEN);

/** The small button that is always there. */
export function EditButton({ route }: { route: Route }) {
  return (
    <button
      className="edit-button"
      aria-label="Edit"
      title="Edit (E)"
      aria-pressed={useEditButtons(route)}
      onClick={() => toggleEditButtons(route)}
    >
      <Icon path={ICONS.edit} />
    </button>
  );
}

/** For the Settings page. */
export function PinSetting() {
  const hasPin = useWatching().shared.editingPin !== null;
  const change = () => ask({ why: "choose", run: () => notify({ text: "The PIN was changed" }) });
  return (
    <section>
      <h2>Editing</h2>
      <p>
        The same PIN turns on editing on every device. It goes off when the app is closed, or after
        half an hour without use.
      </p>
      {/* This page is there without editing, so the old PIN comes first. */}
      <button onClick={() => whenEditing(hasPin ? change : () => {})}>
        {hasPin ? "Change the PIN…" : "Choose a PIN…"}
      </button>
    </section>
  );
}

/** Asks for the PIN, or lets a person choose one, whenever something needs it. */
export function PinDialog({ store }: { store: Store }) {
  const asked = useAsked();
  return asked && <AskForPin store={store} asked={asked} />;
}

function AskForPin({ store, asked }: { store: Store; asked: NonNullable<Asked> }) {
  const saved = useSharedSettings(store)?.editingPin;
  // The new PIN arrives here before saving it has finished.
  const [isSaving, setSaving] = useState(false);
  const [isOwner, setOwner] = useState(false);
  const close = () => ask(null);
  const done = () => {
    startEditing();
    close();
    // The dialog gives the focus back first.
    setTimeout(asked.run);
  };
  const isChoosing = isSaving || asked.why === "choose" || isOwner || saved === null;
  return (
    <Dialog label="PIN" className="profiles pin" onClose={close}>
      {saved === undefined ? (
        <p role="status">Loading…</p>
      ) : isChoosing ? (
        <ChoosePin
          save={async (pin) => {
            setSaving(true);
            try {
              if (await savePin(store, pin, asked.why === "edit" && !isOwner)) done();
            } finally {
              setSaving(false);
            }
          }}
          onClose={close}
        />
      ) : (
        saved && (
          <EnterPin
            matches={(pin) => matchesPin(pin, saved)}
            onDone={done}
            onForgotten={() => setOwner(true)}
            onClose={close}
          />
        )
      )}
    </Dialog>
  );
}

function PinField({
  label,
  value,
  onChange,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="field">
      {label}
      {/* Not a password field, or browsers would offer to save it for everyone. */}
      <input
        className="pin-field"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={8}
        autoFocus={autoFocus}
        value={value}
        onChange={({ target }) => onChange(target.value.replace(/\D/g, ""))}
      />
    </label>
  );
}

function EnterPin({
  matches,
  onDone,
  onForgotten,
  onClose,
}: {
  matches: (pin: string) => Promise<boolean>;
  onDone: () => void;
  onForgotten: () => void;
  onClose: () => void;
}) {
  const [pin, setPin] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function check(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    setBusy(true);
    if (isPin(pin) && (await matches(pin))) return onDone();
    setBusy(false);
    setPin("");
    setProblem("That is not the PIN. Try again.");
  }
  async function forget() {
    if (!services) return;
    setBusy(true);
    setProblem(null);
    try {
      await confirmOwner(services.auth);
      onForgotten();
    } catch (error) {
      setProblem(describeSignInError(error));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void check(event)}>
      <h2>Turn on editing</h2>
      <PinField label="PIN" autoFocus value={pin} onChange={setPin} />
      {problem && <p role="alert">{problem}</p>}
      <p className="hint">
        <button type="button" className="link" disabled={isBusy} onClick={() => void forget()}>
          Forgot the PIN?
        </button>{" "}
        Sign in with Google again to choose another one.
      </p>
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" disabled={isBusy || pin === ""}>
          Turn on
        </button>
      </div>
    </form>
  );
}

function ChoosePin({
  save,
  onClose,
}: {
  save: (pin: string) => Promise<void>;
  onClose: () => void;
}) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    if (!isPin(pin)) return setProblem("Use 4 to 8 digits.");
    if (pin !== again) return setProblem("The two are not the same.");
    setBusy(true);
    setProblem(null);
    try {
      await save(pin);
    } catch (error) {
      console.error("The PIN could not be saved", error);
      setProblem("The PIN could not be saved. Check the connection, and try again.");
    }
    setBusy(false);
  }
  return (
    <form onSubmit={(event) => void submit(event)}>
      <h2>Choose a PIN for editing</h2>
      <p>
        It is asked for before anything in the library can be changed, on every device. Watching,
        favorites, the wishlist and Settings need no PIN.
      </p>
      <PinField label="New PIN, 4 to 8 digits" autoFocus value={pin} onChange={setPin} />
      <PinField label="The same PIN again" value={again} onChange={setAgain} />
      {problem && <p role="alert">{problem}</p>}
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" disabled={isBusy || pin === "" || again === ""}>
          Save
        </button>
      </div>
    </form>
  );
}
