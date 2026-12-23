/** A random ID that stays with this installation or browser. */
export function deviceId(storage: Storage = localStorage): string {
  const key = "vlm.deviceId";
  let id = storage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    storage.setItem(key, id);
  }
  return id;
}
