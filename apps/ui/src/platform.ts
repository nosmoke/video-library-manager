import { can as platformCan, type Capability } from "@vlm/core";
import { invoke } from "@tauri-apps/api/core";

export const platform = __PLATFORM__;
export const appVersion = __APP_VERSION__;

/** Whether the running app has an ability. Ask this, never for the platform. */
export const can = (capability: Capability): boolean => platformCan(platform, capability);

/** Commands of the native Windows part; see apps/windows/src-tauri/src/lib.rs. */
export const native = {
  /** Signs in through the normal browser and returns a Google ID token. */
  googleSignIn: () => invoke<string>("google_sign_in"),
  computerName: () => invoke<string>("computer_name"),
  /** Lets the person choose a folder. Null when they cancel. */
  pickFolder: () => invoke<string | null>("pick_folder"),
  /** Lets the person choose a program, such as a media player. Null when they cancel. */
  pickProgram: () => invoke<string | null>("pick_program"),
  /**
   * Asks the Claude Code on this PC and returns what it prints. Fails with
   * "claude-not-installed" where there is none.
   */
  askClaude: (question: {
    model: string;
    instructions: string;
    schema: string;
    question: string;
  }) => invoke<string>("ask_claude", question),
  hasClaudeApiKey: () => invoke<boolean>("has_claude_api_key"),
  /** Kept in Windows Credential Manager. Null removes it. */
  setClaudeApiKey: (key: string | null) => invoke<void>("set_claude_api_key", { key }),
  /** A JPEG as base64. Null when Windows cannot show this video; fails when it is out of reach. */
  stillImage: (path: string) =>
    invoke<{ width: number; height: number; image: string } | null>("still_image", { path }),
};
