import drawing from "../../../brand/logo.svg?raw";

/** The icon and the name. The letters take the color of the text around them. */
export function Logo() {
  return <span className="logo" dangerouslySetInnerHTML={{ __html: drawing }} />;
}
