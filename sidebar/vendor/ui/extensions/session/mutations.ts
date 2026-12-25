import { unlink } from "node:fs/promises";
import { errorMessage } from "../i18n.ts";

type DeleteSessionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export async function deleteSessionFile(path: string): Promise<DeleteSessionResult> {
  try {
    await unlink(path);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
